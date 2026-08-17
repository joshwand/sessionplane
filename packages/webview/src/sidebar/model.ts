// Sidebar view state, and the row list the view renders from it. Both halves
// are pure so they can be tested without a DOM. The grouping, scope and
// archive rules come from the @vsagent/session-view package, shared with
// the extension host's native tree; what lives here is the shape mock 4a asks
// for — a group row with a count pill over session rows of up to three lines.

import {
  type Session,
  type SessionActivity,
  type SessionStatus,
} from '@vsagent/protocol';
import {
  ARCHIVED_GROUP_ID,
  DEFAULT_SCOPE,
  SCOPE_LABELS,
  SESSION_SCOPES,
  buildSessionTree,
  formatDiffStat,
  hasTaskRows,
  isActiveSession,
  isWorktreeSession,
  needsYouRollup,
  otherProjectDescription,
  pathBasename,
  relativeTime,
  type SessionScope,
} from '@vsagent/session-view';

import type { SidebarHostMessage } from './bridge.js';

export interface SidebarState {
  sessions: Session[];
  pinnedSessionIds: string[];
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
    case 'pinned':
      return { ...state, pinnedSessionIds: [...message.sessionIds] };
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
 * Trailing segments of the meta line, after the status word and the branch
 * chip: the worktree label and the diff stat. Both when both apply — a
 * worktree session that changed files has two facts worth carrying, and the
 * row has the width for them at this size.
 */
export function sessionMetaTrailing(session: Session): string[] {
  const parts: string[] = [];
  if (isWorktreeSession(session)) {
    const label = pathBasename(session.worktreePath ?? '');
    parts.push(label === '' || label === session.gitBranch ? 'worktree' : `worktree ${label}`);
  }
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
  /** True when the session has delegated work the twisty stands for. */
  hasChildren: boolean;
  /**
   * True when the session runs in a managed worktree. The row carries it so
   * the native context menu can offer the merge and remove commands only where
   * there is a worktree to act on.
   */
  isWorktree: boolean;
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

export type SidebarRow = SidebarGroupRow | SidebarSessionRow | SidebarMessageRow;

/** A row that takes part in the tree: everything except the message rows. */
export type SidebarTreeRow = SidebarGroupRow | SidebarSessionRow;

export function isTreeRow(row: SidebarRow): row is SidebarTreeRow {
  return row.kind !== 'message';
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
  /** 1 for group and footer rows, 2 for the sessions under a group. */
  level: number;
  /** 1-based position among the row's siblings, and how many there are. */
  posinset: number;
  setsize: number;
  /** The group row a session row sits under; undefined at the top level. */
  parentId: string | undefined;
}

export function treeRowMeta(rows: readonly SidebarRow[]): Map<string, TreeRowMeta> {
  const treeRows = rows.filter(isTreeRow);
  const topLevel = treeRows.filter((row) => row.kind === 'group');
  const byParent = new Map<string, SidebarSessionRow[]>();
  for (const row of treeRows) {
    if (row.kind !== 'session') continue;
    const siblings = byParent.get(row.groupId) ?? [];
    siblings.push(row);
    byParent.set(row.groupId, siblings);
  }
  const meta = new Map<string, TreeRowMeta>();
  topLevel.forEach((row, index) => {
    meta.set(row.id, {
      level: 1,
      posinset: index + 1,
      setsize: topLevel.length,
      parentId: undefined,
    });
  });
  for (const [groupId, siblings] of byParent) {
    siblings.forEach((row, index) => {
      meta.set(row.id, {
        level: 2,
        posinset: index + 1,
        setsize: siblings.length,
        parentId: groupId,
      });
    });
  }
  return meta;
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
   * one the other two chips ask.
   */
  count: number | undefined;
  selected: boolean;
}

/**
 * The chip row, counted against every session the daemon reported — not the
 * search results, and not the scoped subset. A chip says how much is behind it,
 * so it has to keep saying that while another chip is the one selected.
 */
export function scopeChips(state: SidebarState): ScopeChip[] {
  const counts: Record<SessionScope, number | undefined> = {
    active: state.sessions.filter(isActiveSession).length,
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
 * The archived bucket's label. The native tree calls the same group
 * "Auto-archived", naming the rule; mock 4a calls it "Archived", naming the
 * place, and the sidebar is the mock's.
 */
const ARCHIVED_LABEL = 'Archived';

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

const NO_EXPANSION: GroupExpansion = new Map();

/**
 * The rows to render for a state. A status message stands in for the whole
 * list, matching what the native tree did with its message row.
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

  const pushSessions = (groupId: string, sessions: readonly Session[]): void => {
    for (const session of sessions) {
      rows.push({
        kind: 'session',
        id: `${groupId}/${session.sessionId}`,
        groupId,
        sessionId: session.sessionId,
        title: session.title,
        state: sessionRowState(session),
        statusWord: sessionStatusWord(session),
        time: relativeTime(session.lastActivityAt, now),
        branch: session.gitBranch === '' ? undefined : session.gitBranch,
        trailing: sessionMetaTrailing(session),
        activity: sessionActivityLine(session),
        pinned: pinned.has(session.sessionId),
        hasChildren: hasTaskRows(session),
        isWorktree: isWorktreeSession(session),
      });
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
