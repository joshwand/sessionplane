// Sidebar view state, and the row list the view renders from it. Both halves
// are pure so they can be tested without a DOM. The grouping, scope and
// archive rules come from the @vsagent/session-view package; what lives here is
// the shape the mocks ask for — a group row with a count pill over session rows
// of up to three lines, each of which nests its delegated work as task rows.

import {
  type Session,
  type SessionActivity,
  type SessionStatus,
  type TaskKind,
  type TaskState,
  type TaskSummary,
} from '@vsagent/protocol';
import {
  ARCHIVED_GROUP_ID,
  DEFAULT_SCOPE,
  SCOPE_LABELS,
  SESSION_SCOPES,
  buildSessionTree,
  formatDiffStat,
  formatTaskElapsed,
  hasTaskRows,
  isActiveSession,
  isTodaySession,
  isWorktreeSession,
  needsYouRollup,
  otherProjectDescription,
  pathBasename,
  plural,
  relativeTime,
  sessionTaskRows,
  taskKindBadge,
  type SessionScope,
} from '@vsagent/session-view';

import type { SidebarHostMessage } from './bridge.js';

export interface SidebarState {
  sessions: Session[];
  pinnedSessionIds: string[];
  /** Sessions the user manually archived, overriding the auto-archive heuristic. */
  archivedSessionIds: string[];
  /** Sessions the user manually exempted from auto-archive. */
  unarchivedSessionIds: string[];
  scope: SessionScope;
  workspaceRoots: string[];
  /** Stands in for the list while set: connection states and the missing bundle. */
  status: string | undefined;
  /**
   * The search box's text. Unlike everything above it this is the view's own,
   * not the host's — but it shapes the same list, so it is folded in here and
   * the row builder reads one state rather than two.
   */
  query: string;
}

export const initialSidebarState: SidebarState = {
  sessions: [],
  pinnedSessionIds: [],
  archivedSessionIds: [],
  unarchivedSessionIds: [],
  scope: DEFAULT_SCOPE,
  workspaceRoots: [],
  status: 'Connecting to daemon…',
  query: '',
};

/** Folds one host message into the view state. Never mutates the state given. */
export function applySidebarMessage(
  state: SidebarState,
  message: SidebarHostMessage,
): SidebarState {
  switch (message.type) {
    case 'sessions':
      return { ...state, sessions: [...message.sessions], status: undefined };
    case 'sessionUpsert': {
      // An upsert that arrives while a status stands in for the list must not
      // half-reveal the list; the status clears on the next full push.
      const index = state.sessions.findIndex((s) => s.sessionId === message.session.sessionId);
      const sessions =
        index === -1
          ? [...state.sessions, message.session]
          : state.sessions.map((s, i) => (i === index ? message.session : s));
      return { ...state, sessions };
    }
    case 'sessionRemoved':
      return {
        ...state,
        sessions: state.sessions.filter((s) => s.sessionId !== message.sessionId),
      };
    case 'focusSearch':
      // The search field is the view's own chrome; the host message only asks
      // for it, and the component that owns the field answers.
      return state;
    case 'taskStopFailed':
      // A refused stop is about a control the component owns — the pending ask
      // it has to let go of, and the note it puts up — not about the sessions
      // this state holds.
      return state;
    case 'pinned':
      return { ...state, pinnedSessionIds: [...message.sessionIds] };
    case 'archived':
      return {
        ...state,
        archivedSessionIds: [...message.archivedSessionIds],
        unarchivedSessionIds: [...message.unarchivedSessionIds],
      };
    case 'scope':
      return { ...state, scope: message.scope };
    case 'workspaceRoots':
      return { ...state, workspaceRoots: [...message.roots] };
    case 'status':
      return { ...state, status: message.text };
  }
}

/**
 * The state a session row is drawn in: which dot, which status colour, which
 * title weight. Derived from the session's status, with `activity.kind` as the
 * tie-breaker for a session whose status the daemon could not read.
 */
export type SessionRowState = 'running' | 'needs-you' | 'done' | 'failed' | 'idle' | 'unknown';

const STATUS_ROW_STATES: Record<SessionStatus, SessionRowState> = {
  running: 'running',
  'needs-input': 'needs-you',
  idle: 'idle',
  done: 'done',
  error: 'failed',
  unknown: 'unknown',
};

/**
 * `activity.kind` read as a row state, for a session whose own status says
 * nothing. The daemon writes the kind alongside the sentence it composed, so a
 * session it could still describe is not drawn as a blank one.
 */
const ACTIVITY_ROW_STATES: Record<NonNullable<Session['activity']>['kind'], SessionRowState> = {
  running: 'running',
  'needs-input': 'needs-you',
  result: 'done',
  idle: 'idle',
};

const ROW_STATE_WORDS: Record<SessionRowState, string> = {
  running: 'running',
  'needs-you': 'needs you',
  done: 'done',
  failed: 'failed',
  idle: 'idle',
  unknown: '',
};

/** Which row state a session draws in. */
export function sessionRowState(session: Session): SessionRowState {
  const fromStatus = STATUS_ROW_STATES[session.status];
  if (fromStatus !== 'unknown') return fromStatus;
  const kind = session.activity?.kind;
  return kind === undefined ? 'unknown' : ACTIVITY_ROW_STATES[kind];
}

/** Separator inside a compound status phrase, as mock 4a writes "idle · no tasks". */
const STATUS_CLAUSE_SEPARATOR = ' · ';

/** Second clause of the idle phrase, for a session whose runner reports no work. */
const NO_TASKS_CLAUSE = 'no tasks';

/**
 * The status word the meta line opens with; empty when there is nothing to say.
 *
 * An idle session says "idle · no tasks" only when its runner is attached and
 * reported an empty task list. `Session.tasks` absent means no runner is
 * attached at all, which makes the task count unknown rather than zero, so
 * that session says only "idle".
 */
export function sessionStatusWord(session: Session): string {
  const word = ROW_STATE_WORDS[sessionRowState(session)];
  if (word !== ROW_STATE_WORDS.idle) return word;
  if (session.tasks === undefined || session.tasks.length > 0) return word;
  return `${word}${STATUS_CLAUSE_SEPARATOR}${NO_TASKS_CLAUSE}`;
}

/**
 * The third line of a session row, or undefined for a row that has only two.
 *
 * A session waiting on the user says what it is waiting for, in prose; a
 * session mid-turn says what it is doing, which the daemon writes as a phrase
 * ending in the thing being worked on ("editing packages/protocol/src/decode.ts")
 * and renders in monospace with its head truncated. A settled session says
 * nothing: the mock's done and idle rows are two lines, and repeating the last
 * thing a finished session did would make every archived row three lines tall.
 */
export interface SessionActivityLine {
  text: string;
  /**
   * Which of the two lines this is. A waiting session's line reads in the UI
   * face in the blocking colour; a running session's reads in monospace and
   * loses its head rather than its tail when the view is narrow, because the
   * end of the daemon's phrase is the file or command that identifies it.
   */
  style: 'needs-you' | 'running';
  /**
   * What the daemon called the thing it described. The line's style follows the
   * row's state, which is a coarser thing: a running row can carry a phrase the
   * daemon marked as a result. The kind is what the glyph in front of the
   * phrase is chosen by, so a line that is not an edit does not claim to be
   * one — which is why the fixed pencil of mock 4a is not what gets drawn.
   */
  kind: SessionActivity['kind'];
}

export function sessionActivityLine(session: Session): SessionActivityLine | undefined {
  const state = sessionRowState(session);
  if (state === 'needs-you') {
    const text = session.activity?.summary ?? session.needs;
    // The fallback text is the thing the session is waiting to be told, so a
    // line the daemon wrote no activity for is still a line about input.
    const kind = session.activity?.kind ?? 'needs-input';
    return text === undefined || text.trim() === '' ? undefined : { text, style: 'needs-you', kind };
  }
  if (state !== 'running') return undefined;
  const activity = session.activity;
  const text = activity?.summary;
  return text === undefined || text.trim() === ''
    ? undefined
    : { text, style: 'running', kind: activity?.kind ?? 'running' };
}

/**
 * The worktree's own directory name, for the rare session where that is not
 * already the branch name on the chip beside it.
 *
 * Worktrees are made branch-named — vsagent's own are, and `git worktree add`
 * defaults to it — so the basename and the branch are usually the same string,
 * and mock 4a's meta line spent width on saying it twice. The fact that a
 * session runs in a worktree at all is carried by the glyph on the branch chip
 * instead; this is only the leftover name, and undefined whenever the chip
 * already shows it.
 */
/** The branch the row names, or undefined for a session on a detached HEAD. */
export function sessionBranchName(session: Session): string | undefined {
  return session.gitBranch === undefined || session.gitBranch === '' ? undefined : session.gitBranch;
}

export function sessionWorktreeLabel(session: Session): string | undefined {
  if (!isWorktreeSession(session)) return undefined;
  const label = pathBasename(session.worktreePath ?? '');
  return label === '' || label === session.gitBranch ? undefined : label;
}

/**
 * Trailing segments of the meta line, after the status word and the branch
 * chip: the worktree's own name where it differs from the branch, and the diff
 * stat. The word "worktree" is no longer among them — see
 * `sessionWorktreeLabel` and the chip glyph that replaced it.
 */
export function sessionMetaTrailing(session: Session): string[] {
  const parts: string[] = [];
  const worktree = sessionWorktreeLabel(session);
  // A session on a detached HEAD, or one whose branch the daemon has not read
  // yet, has no branch chip for the glyph to sit on — so the chip carries the
  // worktree's own name instead and the meta line must not carry it twice.
  if (worktree !== undefined && sessionBranchName(session) !== undefined) parts.push(worktree);
  const diff = formatDiffStat(session.diffStat);
  if (diff !== undefined) parts.push(diff);
  return parts;
}

/** A session row: the three-line row of mock 4a, as data. */
export interface SidebarSessionRow {
  kind: 'session';
  id: string;
  /** The id of the group row this one sits under, for collapsing and row ids. */
  groupId: string;
  sessionId: string;
  title: string;
  state: SessionRowState;
  statusWord: string;
  /** Relative time, right-aligned on line 1. */
  time: string;
  branch: string | undefined;
  trailing: string[];
  activity: SessionActivityLine | undefined;
  pinned: boolean;
  /**
   * True when the session is in the merged Archived group — manually
   * archived, or auto-archived and not exempted. Carried on the row the same
   * way `pinned` is, for the native context menu's when-clause.
   */
  archived: boolean;
  /** True when the session has delegated work the twisty stands for. */
  hasChildren: boolean;
  /** True when that work is on screen: the task rows follow this row. */
  expanded: boolean;
  /**
   * True when the session runs in a managed worktree. The row carries it so
   * the native context menu can offer the merge and remove commands only where
   * there is a worktree to act on, and the branch chip draws the worktree glyph
   * rather than the plain branch one.
   */
  isWorktree: boolean;
  /**
   * The worktree's directory name, when it is not the branch name already on
   * the chip. Usually undefined. See `sessionWorktreeLabel`.
   */
  worktreeLabel?: string;
  /**
   * Why the runner stopped, in its own words, when the daemon has it. It is
   * the same text the chat panel puts in its error banner, and the daemon
   * clears it as soon as the session is driven again — so a row carrying it is
   * a row whose failure has not been recovered from.
   *
   * The row has no line to spend on it: the meta line is already three facts
   * wide and the text is a runner's message, as long as the runner made it. So
   * it rides the row's tooltip and the name the row is announced by, both of
   * which hold prose without pushing anything off screen.
   */
  statusDetail?: string;
  /**
   * What the row is called: the session, not the controls sitting inside it.
   * See `sessionRowAccessibleName`.
   */
  accessibleName: string;
  /**
   * What the pointer is shown when it rests on the row: everything the row
   * knows about the session, a fact per line. See `sessionRowTooltip`.
   */
  tooltip: string;
}

/** Between the clauses of a row's accessible name, as a reader pauses on them. */
const NAME_PART_SEPARATOR = ', ';

/** Says which of the two names on the meta line is the git branch. */
const BRANCH_NAME_PREFIX = 'branch ';

/**
 * The word the branch chip's glyph stands for. The glyph is drawn aria-hidden,
 * so this is the only place a reader is told the session runs in a worktree
 * rather than in the repo's main checkout — the word left the visible row with
 * B34 and must not leave the name with it.
 */
const WORKTREE_WORD = 'worktree';

/**
 * What the branch chip shows, or undefined for a row with no chip at all.
 *
 * Usually the branch. A worktree session with no branch to name — a detached
 * HEAD, or one the daemon has not read a branch for yet — still gets a chip,
 * because the glyph on it is the only thing that says the session's files are
 * not in the repo the group row above it names. That chip falls back to the
 * worktree's own directory name, and to the bare word when there is not even
 * one of those.
 */
export function branchChipName(row: {
  branch: string | undefined;
  isWorktree: boolean;
  worktreeLabel?: string;
}): string | undefined {
  if (row.branch !== undefined) return row.branch;
  if (!row.isWorktree) return undefined;
  return row.worktreeLabel ?? WORKTREE_WORD;
}

/** What the branch chip says about itself when the pointer rests on it. */
export function branchChipTitle(name: string, isWorktree: boolean): string {
  if (!isWorktree) return `${BRANCH_NAME_PREFIX}${name}`;
  // The chip that fell all the way back to the bare word says it once.
  return name === WORKTREE_WORD ? WORKTREE_WORD : `${WORKTREE_WORD} ${name}`;
}

/**
 * How the worktree is spoken about, for the two composed strings that carry it
 * in words: the word alone when the chip beside it already shows the name, and
 * the word plus the directory name when they differ.
 */
function worktreePhrase(row: {
  isWorktree: boolean;
  worktreeLabel?: string;
}): string | undefined {
  if (!row.isWorktree) return undefined;
  return row.worktreeLabel === undefined ? WORKTREE_WORD : `${WORKTREE_WORD} ${row.worktreeLabel}`;
}

/**
 * Says that what follows is the runner's own failure text rather than another
 * fact about the session. It shares its word with the banner the chat panel
 * opens on, so the two places the same text appears introduce it the same way.
 */
const ERROR_DETAIL_PREFIX = 'error: ';

/**
 * What a session row is called, spelled out rather than left to be gathered
 * from the row's contents.
 *
 * A treeitem with no name of its own is named from everything inside it, and
 * inside a session row that includes the twisty, the pin and — on a task row's
 * neighbours — the stop: measured in Chromium, the row came out called "Show
 * tasks Refactor auth 2m Pin session Running", opening with a control's label
 * that contradicts the aria-expanded state right beside it. The controls are
 * still there to be found and pressed, and they still carry their own names;
 * what they stop doing is standing in for the session's.
 *
 * The parts are the row's own lines in the order they are drawn, so what is
 * heard is what is on screen. The glyphs are left out — they are drawn
 * aria-hidden and the words beside them carry the same facts.
 *
 * The failure text closes the name rather than opening it: it is the one part
 * with nothing on screen behind it, and a reader arriving at the row still
 * hears the title, the state and the time first.
 */
export function sessionRowAccessibleName(row: Omit<SidebarSessionRow, 'accessibleName' | 'tooltip'>): string {
  const branch = row.branch === undefined ? undefined : `${BRANCH_NAME_PREFIX}${row.branch}`;
  const detail =
    row.statusDetail === undefined ? undefined : `${ERROR_DETAIL_PREFIX}${row.statusDetail}`;
  const parts = [
    row.title,
    row.statusWord,
    row.time,
    branch,
    // The worktree is spoken as a phrase with its word in it, so the bare
    // directory name the meta line draws beside the glyph is dropped here
    // rather than said twice.
    worktreePhrase(row),
    ...row.trailing.filter((part) => part !== row.worktreeLabel),
    row.activity?.text,
    detail,
  ];
  return parts
    .filter((part): part is string => part !== undefined && part.trim() !== '')
    .join(NAME_PART_SEPARATOR);
}

/** Between the status word and the time on the tooltip's second line. */
const TOOLTIP_FACT_SEPARATOR = ' · ';

/**
 * What resting the pointer on a session row says.
 *
 * The row is three short lines that all ellipsize, and two of the facts behind
 * them — the project the session belongs to and the runner's failure text —
 * are not drawn on it at all. The tooltip is where the whole of it is
 * readable, which is what the native TreeView gave and the webview took away.
 *
 * It is not the accessible name and must not be built from it. A reader
 * arriving at the row hears the name and would hear this a second time as the
 * row's description; the tooltip is for the pointer, which has no other way to
 * read the parts the row truncated. So the two are composed separately, one
 * clause per line here against one phrase per pause there, and the tooltip
 * carries the project path that the name leaves to the group row above it.
 *
 * Lines with nothing behind them are left out rather than drawn empty.
 */
export function sessionRowTooltip(
  row: Omit<SidebarSessionRow, 'accessibleName' | 'tooltip'>,
  projectPath: string | undefined,
): string {
  const status = [row.statusWord, row.time]
    .filter((part) => part !== undefined && part.trim() !== '')
    .join(TOOLTIP_FACT_SEPARATOR);
  const lines = [
    row.title,
    status,
    row.branch === undefined ? undefined : `${BRANCH_NAME_PREFIX}${row.branch}`,
    // Same as the name: the glyph on the chip is not readable as text, so the
    // tooltip says the word and the meta line's bare directory name is not
    // repeated under it.
    worktreePhrase(row),
    row.trailing.filter((part) => part !== row.worktreeLabel).join(TOOLTIP_FACT_SEPARATOR),
    row.activity?.text,
    row.statusDetail === undefined ? undefined : `${ERROR_DETAIL_PREFIX}${row.statusDetail}`,
    projectPath,
  ];
  return lines
    .filter((line): line is string => line !== undefined && line.trim() !== '')
    .join('\n');
}

// ---------------------------------------------------------------------------
// Task rows (mock 3a): the delegated work an expanded session row nests.
// ---------------------------------------------------------------------------

/** Separator between the facts on a task row's detail line, as mock 3a writes them. */
const TASK_DETAIL_SEPARATOR = ' · ';

/** Runs of whitespace in a substrate-written detail, collapsed to single spaces. */
const WHITESPACE_RUN = /\s+/g;

/** Tokens are reported exactly and read in thousands, as the mock's "38k tok". */
const TOKENS_PER_K = 1000;
const TOKENS_UNIT = 'tok';

/**
 * How a settled task ended, opening its detail line. A running task says
 * nothing here: its row already carries a live affordance — a pulsing dot or a
 * stop control — and the word would only repeat what that affordance shows.
 *
 * 'ended' is deliberately not 'done': a row recovered from a sidecar records
 * that the run happened and nothing about how it turned out, so the word
 * reports that it is over without claiming it succeeded.
 */
const TASK_STATE_WORDS: Record<TaskState, string | undefined> = {
  running: undefined,
  ok: 'done',
  error: 'failed',
  stopped: 'stopped',
  closed: 'ended',
};

/**
 * The control at the right-hand end of a task row.
 *
 * Mock 3a gives a subagent a pulsing dot and a run a stop glyph, which is also
 * the useful split: a subagent is the assistant's own delegation and stopping
 * it mid-thought leaves the turn holding half an answer, while a tool run is a
 * process the user can reasonably call off. A settled task offers neither —
 * there is nothing left to pulse or to stop.
 */
export type TaskAffordance = 'pulse' | 'stop' | 'none';

export function taskAffordance(task: TaskSummary): TaskAffordance {
  // A row derived from a sidecar has no live handle behind it at all, so the
  // origin is what rules the affordance out — read from the field the daemon
  // set rather than guessed at from the metrics the row happens to lack.
  if (task.origin === 'transcript') return 'none';
  if (task.state !== 'running') return 'none';
  return task.kind === 'subagent' ? 'pulse' : 'stop';
}

/** "38k tok" / "412 tok": what a task has spent, as the mock's detail line reads. */
export function formatTaskTokens(tokens: number): string {
  const value =
    tokens >= TOKENS_PER_K ? `${Math.round(tokens / TOKENS_PER_K)}k` : `${tokens}`;
  return `${value} ${TOKENS_UNIT}`;
}

/**
 * What a task has spent, for the slot of its own at the end of the title line
 * (B46).
 *
 * Delegated work is where a session's tokens go, and until this the figure sat
 * mid-way along the detail line — "done · 41 steps · 38k tok · 1m 20s" — which
 * a sidebar narrow enough to hold a title ellipsizes before it ever reaches the
 * third segment. So it moves out of that line into a fixed slot the ellipsis
 * cannot eat, and leaves the detail line rather than appearing twice.
 *
 * The figure is the substrate's own count, carried on the task row. A row
 * derived from a sidecar carries no metrics at all, so it has no figure and
 * gets no slot — an empty one rather than a zero, because a subagent that ran
 * did not cost nothing; the number is simply not in hand here.
 *
 * Zero is treated the same way as absent for the same reason the detail line
 * treats it that way: the first progress event of a run reports 0, which is
 * the substrate saying it has not started rather than a fact about the task.
 */
export function taskTokensLabel(task: TaskSummary): string | undefined {
  if (task.tokens === undefined || task.tokens <= 0) return undefined;
  return formatTaskTokens(task.tokens);
}

/**
 * The same figure written out, for the tooltip and the accessible name.
 *
 * The slot on the row abbreviates because it has a slot's width; neither of
 * those two channels does, and "thirty-eight k tok" is not what a reader wants
 * to hear. Grouped with the locale's own separator, as a number a person reads.
 */
export function taskTokensSpoken(task: TaskSummary): string | undefined {
  if (task.tokens === undefined || task.tokens <= 0) return undefined;
  return `${Math.round(task.tokens).toLocaleString('en-US')} tokens`;
}

/**
 * The monospace second line of a task row: "41 steps · 38k tok · 1m 20s" in the
 * mock, and here whatever of that the substrate has actually reported, less the
 * token figure, which B46 gave a slot of its own on the line above. Every
 * metric is optional and grows as the task runs, so a task that has just
 * started renders an empty line rather than zeroes it cannot vouch for.
 *
 * Nothing is truncated to a character budget: the row is two real lines of
 * layout, and the line ellipsizes in CSS at whatever width the sidebar has.
 *
 * A row derived from a sidecar has none of these metrics to report, so its
 * line is built from what the sidecar does hold — how the row ended, and the
 * agent type that ran — rather than from the live fields, which are skipped
 * outright instead of each falling away on its own absence.
 */
export function taskDetailLine(task: TaskSummary): string {
  const parts: string[] = [];
  const stateWord = TASK_STATE_WORDS[task.state];
  if (stateWord !== undefined) parts.push(stateWord);
  if (task.origin === 'transcript') {
    if (task.agentType !== undefined && task.agentType.trim() !== '') {
      parts.push(task.agentType.trim());
    }
    return parts.join(TASK_DETAIL_SEPARATOR);
  }
  // What the task is doing right now: its own sub-step when the substrate
  // reports one, the tool it last reached for otherwise.
  const detail = (task.detail ?? task.lastToolName ?? '').replace(WHITESPACE_RUN, ' ').trim();
  if (detail !== '') parts.push(detail);
  // Every metric here counts up from nothing, so a reported zero is the
  // substrate saying it has not started rather than a fact about the task:
  // the first progress event of a subagent's run carries stepCount 0, and
  // "0 steps" is a claim the row cannot vouch for.
  if (task.stepCount !== undefined && task.stepCount > 0) {
    parts.push(plural(task.stepCount, 'step'));
  }
  // Tokens are deliberately not here: B46 moved them to a slot of their own on
  // the title line, where the detail line's ellipsis cannot reach them. See
  // `taskTokensLabel`.
  if (task.elapsedMs !== undefined && task.elapsedMs > 0) {
    const elapsed = formatTaskElapsed(task.elapsedMs);
    if (elapsed !== '') parts.push(elapsed);
  }
  return parts.join(TASK_DETAIL_SEPARATOR);
}

/** A task row: mock 3a's badge chip over a two-line body, nested under a session. */
export interface SidebarTaskRow {
  kind: 'task';
  id: string;
  /** The session row this one nests under — its parent in the tree. */
  sessionRowId: string;
  /** The session the task belongs to, which is what `sessions.stopTask` takes. */
  sessionId: string;
  taskId: string;
  /** What the row delegates to, kept apart from the badge the chip draws. */
  taskKind: TaskKind;
  /**
   * The Agent call that spawned a subagent, when the source named one. It is
   * the second way to address the sidecar, for the roughly one subagent in
   * three whose sidecar carries no metadata naming an agentId.
   */
  toolUseId?: string;
  /** The type chip at the head of the row: SUB for a subagent, RUN for a tool run. */
  badge: string;
  title: string;
  detail: string;
  /**
   * What the task has spent, already formatted ("38k tok"), for the slot at the
   * end of the title line (B46). Undefined when the source reports no figure,
   * which is every row derived from a sidecar; the slot is then not drawn at
   * all rather than drawn empty or with a placeholder in it.
   */
  tokensLabel?: string;
  /**
   * The same figure unabbreviated, for the channels that are read rather than
   * scanned. "38k tok" is a glance-width abbreviation; a screen reader saying
   * it aloud, and a tooltip with room for the whole word, both want "38,142
   * tokens". Undefined exactly when `tokensLabel` is.
   */
  tokensSpoken?: string;
  state: TaskState;
  affordance: TaskAffordance;
  /**
   * True when nothing on this row can be acted on: a row recovered from a
   * sidecar, or a row under a session vsagent only observes. Both cases have
   * the same consequence — the extension holds no live handle on the task —
   * so the row leads to what can be read rather than to what can be driven.
   */
  readOnly: boolean;
  /**
   * What the row is called: the task, not the stop control sitting inside it.
   * See `taskRowAccessibleName`.
   */
  accessibleName: string;
  /** What the pointer is shown when it rests on the row. See `taskRowTooltip`. */
  tooltip: string;
}

/**
 * The word a running task's name carries for its state.
 *
 * A settled task's detail line opens with how it ended — `TASK_STATE_WORDS`
 * puts "done", "failed", "stopped" or "ended" there — so the name already says
 * what state the row is in. A running task's detail line says nothing about its
 * state, because on screen the pulse or the stop control shows it, and neither
 * of those is announced. This is the word that stands in for them.
 */
const TASK_RUNNING_WORD = 'running';

/**
 * The badge chip in words. The chip itself is the abbreviation the row has
 * width for, and "S U B" is not what a reader wants to hear; the name says what
 * the row would say aloud. A kind this build has not heard of falls back to the
 * daemon's own word for it, on the same reasoning `taskKindBadge` does.
 */
const TASK_KIND_WORDS: Record<string, string> = {
  subagent: 'subagent',
  'tool-run': 'tool run',
};

function taskKindWord(kind: string): string {
  return TASK_KIND_WORDS[kind] ?? kind.replace(/-/g, ' ');
}

/**
 * What a task row is called, spelled out rather than gathered from the row's
 * contents.
 *
 * The same defect the session rows had: a treeitem with no name of its own is
 * named from everything inside it, and inside a task row that includes the stop
 * button, so the row came out called "pnpm -r test running Stop task" — a
 * control's label standing in for the task's own name. The button keeps its
 * label, which describes the button; what it stops doing is naming the row.
 *
 * The badge is the one piece of the row that is spelled out rather than left
 * out: it is the only thing on a live row that says a subagent apart from a
 * tool run, and unlike the glyphs elsewhere no words beside it repeat the fact.
 */
export function taskRowAccessibleName(row: Omit<SidebarTaskRow, 'accessibleName' | 'tooltip'>): string {
  const state = row.state === 'running' ? TASK_RUNNING_WORD : undefined;
  // The token figure left the detail line for a slot of its own (B46), so the
  // name has to pick it up there or a reader would stop hearing it.
  return [taskKindWord(row.taskKind), row.title, state, row.detail, row.tokensSpoken]
    .filter((part): part is string => part !== undefined && part.trim() !== '')
    .join(NAME_PART_SEPARATOR);
}

/**
 * What resting the pointer on a task row says: what kind of work it is and
 * what it is called, then how it is going. Both of the row's lines ellipsize
 * at the sidebar's width, and a subagent's title is the prompt it was given,
 * which is the line most likely to be cut. The token figure is written out here
 * rather than abbreviated: the slot on the row has a slot's width, a tooltip
 * line does not.
 */
export function taskRowTooltip(row: Omit<SidebarTaskRow, 'accessibleName' | 'tooltip'>): string {
  const state = row.state === 'running' ? TASK_RUNNING_WORD : undefined;
  return [
    `${taskKindWord(row.taskKind)}${NAME_PART_SEPARATOR}${row.title}`,
    state,
    row.detail,
    row.tokensSpoken,
  ]
    .filter((part): part is string => part !== undefined && part.trim() !== '')
    .join('\n');
}

/** A group row: project header, standalone group, or hidden-project footer. */
export interface SidebarGroupRow {
  kind: 'group';
  id: string;
  label: string;
  /**
   * Which chrome the row draws in: a project header carries a folder glyph and
   * a path, the archived bucket is the same glyph drained of hue, and the
   * pinned group and hidden-project footers carry neither.
   */
  variant: 'project' | 'pinned' | 'archived' | 'other';
  /** The monospace line beside the name: a project path or an attention rollup. */
  subtext: string | undefined;
  /** True when the subtext is an attention rollup rather than a path. */
  subtextIsRollup: boolean;
  /** The number in the right-aligned pill. */
  count: number;
  collapsed: boolean;
  /** False for a footer row, which has no sessions of its own to reveal. */
  collapsible: boolean;
  /**
   * The repo root a project row stands for, for the project-scoped commands in
   * the native context menu. Undefined on the rows that are not a project.
   */
  projectPath: string | undefined;
  /**
   * The sessions currently listed under this group — the ones its own rows
   * were just pushed for, in the same order — for the bulk-archive control a
   * project header offers. Empty on every other variant: the Pinned and
   * Archived buckets and the hidden-project footer have no bulk archive of
   * their own, and a footer's sessions are the ones the scope filter is
   * holding back rather than ones actually on screen under it.
   */
  sessionIds: readonly string[];
}

/**
 * A row that stands in for the list: the connection states, the scope filter's
 * "everything is hidden" note, and the empty state. The hint is a second, quieter
 * line naming what to do about it, for the messages that have an answer.
 */
export interface SidebarMessageRow {
  kind: 'message';
  id: string;
  text: string;
  hint?: string;
}

export type SidebarRow =
  | SidebarGroupRow
  | SidebarSessionRow
  | SidebarTaskRow
  | SidebarMessageRow;

/** A row that takes part in the tree: everything except the message rows. */
export type SidebarTreeRow = SidebarGroupRow | SidebarSessionRow | SidebarTaskRow;

export function isTreeRow(row: SidebarRow): row is SidebarTreeRow {
  return row.kind !== 'message';
}

/** Depth of each kind of row: groups at the root, sessions under them, tasks under those. */
const ROW_LEVELS: Record<SidebarTreeRow['kind'], number> = {
  group: 1,
  session: 2,
  task: 3,
};

/** The row a given row is nested under, or undefined at the top level. */
function rowParentId(row: SidebarTreeRow): string | undefined {
  switch (row.kind) {
    case 'group':
      return undefined;
    case 'session':
      return row.groupId;
    case 'task':
      return row.sessionRowId;
  }
}

/**
 * Whether a row is open, closed, or has nothing to open — what aria-expanded
 * states and what the arrow keys act on. Undefined means the row is a leaf.
 */
export function rowExpanded(row: SidebarTreeRow): boolean | undefined {
  if (row.kind === 'group') return row.collapsible ? !row.collapsed : undefined;
  if (row.kind === 'session') return row.hasChildren ? row.expanded : undefined;
  return undefined;
}

/**
 * What one row has to tell a screen reader about its place in the tree, and
 * what the arrow keys need to find its parent.
 *
 * The rows are rendered flat rather than nested, the way VS Code's own lists
 * are, so each row states its depth and its position among its siblings
 * instead of the markup implying them.
 */
export interface TreeRowMeta {
  /** 1 for group and footer rows, 2 for their sessions, 3 for a session's tasks. */
  level: number;
  /**
   * 1-based position among the row's siblings, and how many there are. Both
   * are counted per parent, so a session's tasks are numbered within that
   * session rather than across the list.
   */
  posinset: number;
  setsize: number;
  /** The row this one is nested under; undefined at the top level. */
  parentId: string | undefined;
}

export function treeRowMeta(rows: readonly SidebarRow[]): Map<string, TreeRowMeta> {
  const byParent = new Map<string | undefined, SidebarTreeRow[]>();
  for (const row of rows) {
    if (!isTreeRow(row)) continue;
    const parentId = rowParentId(row);
    const siblings = byParent.get(parentId) ?? [];
    siblings.push(row);
    byParent.set(parentId, siblings);
  }
  const meta = new Map<string, TreeRowMeta>();
  for (const [parentId, siblings] of byParent) {
    siblings.forEach((row, index) => {
      meta.set(row.id, {
        level: ROW_LEVELS[row.kind],
        posinset: index + 1,
        setsize: siblings.length,
        parentId,
      });
    });
  }
  return meta;
}

/**
 * What a row is, as opposed to where it is drawn.
 *
 * A row id embeds the row's place in the tree — a session's is
 * `<group>/<sessionId>` — so a session that changes group gets a new id for the
 * same session, and a task row under it gets a new id too. That is what the
 * expansion state is keyed around, and it is what focus recovery needs as well:
 * a row that moved is still on screen and still the row the user was on, and
 * following it there is not the same problem as a row that has gone.
 */
export function rowIdentity(row: SidebarTreeRow): string {
  if (row.kind === 'session') return `${SESSION_IDENTITY_PREFIX}${row.sessionId}`;
  if (row.kind === 'task') return `${TASK_IDENTITY_PREFIX}${row.sessionId}/${row.taskId}`;
  // A group row's id does not move: it is built from what the group is.
  return row.id;
}

const SESSION_IDENTITY_PREFIX = 'session:';
const TASK_IDENTITY_PREFIX = 'task:';

/**
 * The row a row is nested under, then that row's parent, and so on up to the
 * top level — nearest ancestor first.
 *
 * It is what focus falls back to when the row holding it stops being rendered:
 * a twisty closing over the task row that held the keyboard, and a runner
 * detaching, both take a row away while its ancestors are still on screen. A
 * row that only moved — a pin lifting a session into the pinned group — is
 * found by `rowIdentity` instead, and never reaches this. The chain has to be
 * read while the row is still there, because a row that has gone is no longer
 * in the meta map to be asked where it sat.
 */
export function ancestorRowIds(
  rowId: string,
  meta: ReadonlyMap<string, TreeRowMeta>,
): string[] {
  const chain: string[] = [];
  let current = meta.get(rowId)?.parentId;
  while (current !== undefined && !chain.includes(current)) {
    chain.push(current);
    current = meta.get(current)?.parentId;
  }
  return chain;
}

/**
 * What the search box matches against: the things a user knows a session by.
 * The branch and the project are in because a session is as often looked for
 * by where it is working as by what it is called, and the id is in because it
 * is what "Copy Session ID" puts on the clipboard.
 */
function searchHaystack(session: Session): string[] {
  return [
    session.title,
    session.project.name,
    session.project.rootPath,
    session.gitBranch ?? '',
    session.sessionId,
  ];
}

/**
 * Sessions matching the search text, case-insensitively, on any of the fields
 * above. An empty or blank query matches everything rather than nothing.
 */
export function filterSessions(sessions: readonly Session[], query: string): Session[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') return [...sessions];
  return sessions.filter((session) =>
    searchHaystack(session).some((field) => field.toLowerCase().includes(needle)),
  );
}

/** One scope chip: mock 1a's `Active 4` / `This workspace` / `All 61` row. */
export interface ScopeChip {
  scope: SessionScope;
  label: string;
  /**
   * The number beside the label, or undefined for a chip that has none. The
   * workspace chip is the one without: what it counts depends on the folders
   * open, which makes the number an answer to a different question than the
   * one the other chips ask.
   */
  count: number | undefined;
  selected: boolean;
}

/**
 * The chip row, counted against every session the daemon reported — not the
 * search results, and not the scoped subset. A chip says how much is behind it,
 * so it has to keep saying that while another chip is the one selected.
 */
export function scopeChips(state: SidebarState, now: number = Date.now()): ScopeChip[] {
  const counts: Record<SessionScope, number | undefined> = {
    active: state.sessions.filter(isActiveSession).length,
    today: state.sessions.filter((session) => isTodaySession(session, now)).length,
    workspace: undefined,
    all: state.sessions.length,
  };
  return SESSION_SCOPES.map((scope) => ({
    scope,
    label: SCOPE_LABELS[scope],
    count: counts[scope],
    selected: state.scope === scope,
  }));
}

/**
 * Said when the search text, rather than the scope, is what emptied the list.
 */
const NO_MATCHES_TEXT = 'No sessions match that search.';
const NO_MATCHES_HINT = 'Clear the search box to see the whole list.';

/**
 * The empty state. A webview view gets no `viewsWelcome` contribution — that is
 * a tree-view affordance — so a view with nothing to list has to say so itself,
 * or it renders as a blank panel that reads as broken.
 */
const NO_SESSIONS_TEXT = 'No agent sessions yet.';
const NO_SESSIONS_HINT = 'Run "vsagent: New Session" to start one.';

/**
 * Said when the daemon knows about sessions but the scope filter is holding all
 * of them back and no footer row accounted for them either. The usual
 * everything-hidden case is answered by buildSessionTree's own message, which
 * counts the sessions and names the active filter; this covers the remainder.
 */
const ALL_HIDDEN_TEXT = 'No sessions match the current filter.';
const ALL_HIDDEN_HINT = 'Widen it with "vsagent: Filter Sessions".';

/**
 * The archived bucket's label. buildSessionTree's own node for this group
 * already carries this same label, so the override below (`archived ?
 * ARCHIVED_LABEL : node.label`) is currently redundant with node.label. The
 * constant stays as the named source of truth for the string, in case the
 * two are ever allowed to diverge again.
 */
const ARCHIVED_LABEL = 'Archived';

/** The archived group's row id, as sidebarRows builds it: `group:<ARCHIVED_GROUP_ID>`. */
const ARCHIVED_GROUP_ROW_ID = `group:${ARCHIVED_GROUP_ID}`;

/** Groups the view starts with open. The archive stays shut until asked for. */
function defaultExpanded(groupId: string): boolean {
  return groupId !== `group:${ARCHIVED_GROUP_ID}`;
}

/**
 * Whether each group is open. A group the user has not touched is absent, and
 * falls back to the default for its kind, so a newly arrived project opens
 * without the view having to seed anything.
 */
export type GroupExpansion = ReadonlyMap<string, boolean>;

export function isGroupCollapsed(groupId: string, expansion: GroupExpansion): boolean {
  return !(expansion.get(groupId) ?? defaultExpanded(groupId));
}

/** Prefix on a session's expansion key, holding it clear of the group ids. */
const SESSION_EXPANSION_PREFIX = 'session:';

/**
 * Whether a session's task rows are on screen. Sessions start closed, unlike
 * the groups above them: a project group is the list, while the delegated work
 * under a session is detail the user asks for — opening every busy session by
 * default would push the sessions themselves off the top of a narrow sidebar.
 *
 * The state is filed under the session, not under the row that draws it. A
 * session row's id embeds the group it is rendered in, and a session changes
 * groups while it sits there: pinning moves it from `project:<root>/<id>` to
 * `group:pinned/<id>`. Keyed by the row, the open task list would be looked up
 * under a name nothing had ever written — the tasks would shut on the pin —
 * and the entry stranded under the old name would open them again on the way
 * back. Keyed by the session, the state travels with it.
 */
export function isSessionExpanded(sessionId: string, expansion: GroupExpansion): boolean {
  return expansion.get(`${SESSION_EXPANSION_PREFIX}${sessionId}`) ?? false;
}

/**
 * Where a row's open/closed state is filed, or undefined for a row with
 * nothing to open. Groups answer to their own row id, which is stable; a
 * session answers to its session id, for the reason above. One map holds both
 * because the two kinds of key cannot collide.
 */
export function expansionKey(row: SidebarTreeRow): string | undefined {
  if (row.kind === 'group') return row.collapsible ? row.id : undefined;
  if (row.kind === 'session') return `${SESSION_EXPANSION_PREFIX}${row.sessionId}`;
  return undefined;
}

/** True when anything in the list is open, which is what "collapse all" needs. */
export function anyRowExpanded(rows: readonly SidebarRow[]): boolean {
  return rows.some((row) => isTreeRow(row) && rowExpanded(row) === true);
}

/**
 * Every group and every session set open, or every one set shut.
 *
 * It answers for more than the rows on screen: a session inside a collapsed
 * group has no row, and an expand-all that only wrote what it could see would
 * open the groups and leave the sessions inside them shut, so a second press
 * would be needed for what the first one said it did. The sessions come from
 * the state, which holds them all; the groups come from whatever rows the
 * caller passes, so it is the caller's business to pass rows that were not
 * narrowed by the search — a group the search is hiding is still a group the
 * press is about.
 *
 * What it writes is a patch, not the whole answer: it names only the rows it
 * was given, and a group outside the current scope has no row anywhere to be
 * named by. Merged over the expansion already held, such a group keeps the
 * state the user left it in rather than being reset to a default by a press
 * that could not see it.
 */
export function allExpanded(
  rows: readonly SidebarRow[],
  sessions: readonly Session[],
  expanded: boolean,
): GroupExpansion {
  const next = new Map<string, boolean>();
  for (const row of rows) {
    if (!isTreeRow(row)) continue;
    const key = expansionKey(row);
    if (key !== undefined) next.set(key, expanded);
  }
  for (const session of sessions) {
    next.set(`${SESSION_EXPANSION_PREFIX}${session.sessionId}`, expanded);
  }
  return next;
}

const NO_EXPANSION: GroupExpansion = new Map();

/**
 * The rows to render for a state. A status message stands in for the whole
 * list rather than being rendered alongside it.
 */
export function sidebarRows(
  state: SidebarState,
  now: number = Date.now(),
  expansion: GroupExpansion = NO_EXPANSION,
): SidebarRow[] {
  if (state.status !== undefined) {
    return [{ kind: 'message', id: 'status', text: state.status }];
  }
  // The search runs before the grouping, so the counts, rollups and footers a
  // group row carries describe the list actually on screen.
  const matching = filterSessions(state.sessions, state.query);
  const nodes = buildSessionTree({
    sessions: matching,
    pinnedSessionIds: state.pinnedSessionIds,
    archivedSessionIds: state.archivedSessionIds,
    unarchivedSessionIds: state.unarchivedSessionIds,
    scope: state.scope,
    workspaceRoots: state.workspaceRoots,
    now,
    // Mock 4a groups by project, and the project groups already arrive
    // most-recently-active first, which is the recency the Today group was
    // there to serve. Keeping it would only list today's sessions twice.
    includeTodayGroup: false,
  });
  const pinned = new Set(state.pinnedSessionIds);
  const rows: SidebarRow[] = [];

  const pushGroup = (group: Omit<SidebarGroupRow, 'kind' | 'collapsed'>): boolean => {
    const collapsed = group.collapsible && isGroupCollapsed(group.id, expansion);
    rows.push({ kind: 'group', collapsed, ...group });
    return !collapsed;
  };

  const pushTasks = (sessionRowId: string, session: Session): void => {
    for (const task of sessionTaskRows(session)) {
      const row: Omit<SidebarTaskRow, 'accessibleName' | 'tooltip'> = {
        kind: 'task',
        id: `${sessionRowId}/task:${task.taskId}`,
        sessionRowId,
        sessionId: session.sessionId,
        taskId: task.taskId,
        taskKind: task.kind,
        badge: taskKindBadge(task.kind),
        title: task.label,
        detail: taskDetailLine(task),
        state: task.state,
        affordance: taskAffordance(task),
        readOnly: task.origin === 'transcript' || session.liveness !== 'attached',
      };
      if (task.toolUseId !== undefined) row.toolUseId = task.toolUseId;
      // Both forms of the figure, or neither: they answer the same question in
      // two channels and a row that had one without the other would say a
      // different thing to the eye than to the reader.
      const tokensLabel = taskTokensLabel(task);
      const tokensSpoken = taskTokensSpoken(task);
      if (tokensLabel !== undefined && tokensSpoken !== undefined) {
        row.tokensLabel = tokensLabel;
        row.tokensSpoken = tokensSpoken;
      }
      rows.push({
        ...row,
        accessibleName: taskRowAccessibleName(row),
        tooltip: taskRowTooltip(row),
      });
    }
  };

  const pushSessions = (groupId: string, sessions: readonly Session[]): void => {
    for (const session of sessions) {
      const id = `${groupId}/${session.sessionId}`;
      // Only a session with tasks can be open. A session whose runner detached
      // while its rows were showing closes rather than leaving a chevron on a
      // row with nothing behind it.
      const expanded = hasTaskRows(session) && isSessionExpanded(session.sessionId, expansion);
      const row: Omit<SidebarSessionRow, 'accessibleName' | 'tooltip'> = {
        kind: 'session',
        id,
        groupId,
        sessionId: session.sessionId,
        title: session.title,
        state: sessionRowState(session),
        statusWord: sessionStatusWord(session),
        time: relativeTime(session.lastActivityAt, now),
        branch: sessionBranchName(session),
        trailing: sessionMetaTrailing(session),
        activity: sessionActivityLine(session),
        // A session pulled into the Archived bucket is never rendered as
        // pinned, even if its id is still in pinnedSessionIds: the tree
        // itself gives archiving precedence over pinning (a pinned session
        // that gets archived is filed in Archived, not Pinned), and a row
        // claiming both would offer Unpin next to Unarchive on a row that
        // isn't in the Pinned group.
        pinned: groupId !== ARCHIVED_GROUP_ROW_ID && pinned.has(session.sessionId),
        // The row's group id says whether buildSessionTree filed the session
        // in the merged Archived bucket — the single source of truth for
        // "archived" here, since it already folds the auto-archive heuristic
        // together with the manual override.
        archived: groupId === ARCHIVED_GROUP_ROW_ID,
        hasChildren: hasTaskRows(session),
        expanded,
        isWorktree: isWorktreeSession(session),
      };
      const worktreeLabel = sessionWorktreeLabel(session);
      if (worktreeLabel !== undefined) row.worktreeLabel = worktreeLabel;
      // A detail of nothing but whitespace is the same as none: it would put an
      // empty tooltip on the row and an "error: " with nothing after it in the
      // name.
      const detail = session.statusDetail?.replace(WHITESPACE_RUN, ' ').trim();
      if (detail !== undefined && detail !== '') row.statusDetail = detail;
      rows.push({
        ...row,
        accessibleName: sessionRowAccessibleName(row),
        tooltip: sessionRowTooltip(row, session.project.rootPath),
      });
      if (expanded) pushTasks(id, session);
    }
  };

  for (const node of nodes) {
    switch (node.kind) {
      case 'group': {
        const id = `group:${node.id}`;
        const archived = node.id === ARCHIVED_GROUP_ID;
        const open = pushGroup({
          id,
          label: archived ? ARCHIVED_LABEL : node.label,
          variant: archived ? 'archived' : 'pinned',
          subtext: undefined,
          subtextIsRollup: false,
          count: node.sessions.length,
          collapsible: true,
          projectPath: undefined,
          sessionIds: [],
        });
        if (open) pushSessions(id, node.sessions);
        break;
      }
      case 'project': {
        const id = `project:${node.project.rootPath}`;
        const collapsed = isGroupCollapsed(id, expansion);
        // A collapsed group hides whatever is waiting behind it, so it trades
        // its path for the count of what wants the user.
        const rollup = collapsed ? needsYouRollup(node.needsYouCount) : undefined;
        const open = pushGroup({
          id,
          label: node.project.name,
          variant: 'project',
          subtext: rollup ?? node.project.rootPath,
          subtextIsRollup: rollup !== undefined,
          count: node.sessions.length,
          collapsible: true,
          projectPath: node.project.rootPath,
          sessionIds: node.sessions.map((s) => s.sessionId),
        });
        if (open) pushSessions(id, node.sessions);
        break;
      }
      case 'other-project':
        // A footer row has nothing to expand: its sessions are the ones the
        // scope filter is holding back, so the row states the count and the
        // attention behind it rather than offering to open.
        pushGroup({
          id: `other:${node.project.rootPath}`,
          label: node.project.name,
          variant: 'other',
          subtext: otherProjectDescription(node),
          subtextIsRollup: node.needsYouCount > 0,
          count: node.hiddenCount,
          collapsible: false,
          projectPath: node.project.rootPath,
          sessionIds: [],
        });
        break;
      case 'message':
        rows.push({ kind: 'message', id: `message:${rows.length}`, text: node.text });
        break;
      case 'session':
      case 'task':
        // buildSessionTree only returns these as children of the nodes above.
        break;
    }
  }
  if (rows.length === 0) {
    // Nothing to list and nothing said about why. Which of the three it is
    // turns on what took the sessions away: no sessions at all means the user
    // has never started one, a search that matched none is answered by the
    // search, and otherwise the scope filter took every last one.
    let empty = { text: NO_SESSIONS_TEXT, hint: NO_SESSIONS_HINT };
    if (state.sessions.length > 0) {
      empty =
        matching.length === 0
          ? { text: NO_MATCHES_TEXT, hint: NO_MATCHES_HINT }
          : { text: ALL_HIDDEN_TEXT, hint: ALL_HIDDEN_HINT };
    }
    rows.push({ kind: 'message', id: 'empty', ...empty });
  }
  return rows;
}
