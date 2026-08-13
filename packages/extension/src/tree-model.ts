// Shape of the sessions tree: scope filtering, grouping, the auto-archive
// heuristic, and the single description line each session row gets. Kept free
// of vscode imports so it can be unit-tested directly; tree.ts turns the nodes
// this module returns into TreeItems.

import { basename, sep } from 'node:path';

import type { ProjectRef, Session, SessionStatus, TaskSummary, TaskState } from '@vsagent/protocol';

/** Scopes the sessions view can be filtered to. */
export const SESSION_SCOPES = ['active', 'workspace', 'all'] as const;
export type SessionScope = (typeof SESSION_SCOPES)[number];

export const SCOPE_LABELS: Record<SessionScope, string> = {
  active: 'Active',
  workspace: 'This workspace',
  all: 'All',
};

export const DEFAULT_SCOPE: SessionScope = 'all';

/** Statuses that count as a session still in play, for scope and active counts. */
const ACTIVE_STATUSES: ReadonlySet<SessionStatus> = new Set<SessionStatus>([
  'running',
  'needs-input',
  'idle',
]);

const DAY_MS = 86_400_000;

/** Auto-archive: strictly fewer than this many user turns. */
const ARCHIVE_MAX_TURNS = 2;
/**
 * Auto-archive: strictly fewer than this many assistant responses.
 *
 * The daemon counts responses deduplicated by message id, not transcript
 * records: one API response arrives as several records — thinking, text, one
 * per tool call — and counting those would measure tool use rather than how
 * much the assistant said. So the numbers here are small. A trivial session is
 * one question answered once, which costs 1 response, or 2 when the assistant
 * takes a tool round-trip before answering; 3 is the first count that means a
 * conversation. Sessions driven entirely through slash commands report few
 * human turns and many responses, and land above this line.
 */
const ARCHIVE_MAX_ASSISTANT_TURNS = 3;
/** Auto-archive: last activity at least this long ago. */
const ARCHIVE_MIN_AGE_MS = DAY_MS;

/**
 * Character budget for a session row's description. Native tree items give one
 * label line plus one description line, so everything below the title competes
 * for this budget.
 */
const DESCRIPTION_MAX_CHARS = 72;

/**
 * Raw cap on the activity sentence before the budget rules see it.
 *
 * Fifty-four is the most that can render beside the segments that are never
 * dropped: the widest status word ("needs you", 9) plus two separators (6) plus
 * a three-character relative time ("now", "59m", "23h") uses the other 18 of
 * the 72. A wider status word or a longer time form (a session parked for
 * hundreds of days reads "400d") simply pushes the line into the overflow path,
 * which shortens the activity further rather than dropping the time.
 *
 * The daemon clamps its summary at 80 characters for transport; this narrower
 * clamp is the row's presentation budget. Truncating twice is harmless because
 * the daemon's cut lands well past the 54th character, so its ellipsis is
 * never part of what renders.
 */
const ACTIVITY_MAX_CHARS = 54;

/** The activity sentence is never squeezed below this before other cuts apply. */
const ACTIVITY_MIN_CHARS = 20;

const DESCRIPTION_SEPARATOR = ' · ';

const ELLIPSIS = '…';

/**
 * Minus sign for the diff stat (U+2212), matching the design mock's "+312 −44".
 * The extension owns the diff numbers on a session row: it is the side that has
 * to drop them when the line runs over budget.
 */
const MINUS_SIGN = '−';

/** How often the view re-renders itself so elapsed times keep advancing. */
export const TREE_REFRESH_INTERVAL_MS = 30_000;

/**
 * Periodic tick used to re-render the tree without asking the daemon anything.
 * Lives here rather than in tree.ts so it can be tested without the vscode
 * module; the caller supplies what a tick should do and disposes the ticker
 * with the extension.
 */
export function createRefreshTicker(
  onTick: () => void,
  intervalMs: number = TREE_REFRESH_INTERVAL_MS,
): { dispose: () => void } {
  const timer = setInterval(onTick, intervalMs);
  // A pending timer must not hold a host process open on shutdown.
  timer.unref?.();
  return {
    dispose: () => {
      clearInterval(timer);
    },
  };
}

/** The slice of a vscode TreeView the visibility catch-up needs. */
export interface VisibilitySource {
  onDidChangeVisibility(listener: (e: { visible: boolean }) => void): { dispose: () => void };
}

/**
 * One catch-up render when a view becomes visible again. The ticker skips
 * hidden views, so a view parked for an hour would otherwise show the times it
 * had when it was parked until the next tick came round. Lives here, typed
 * against the shape rather than the vscode module, so it can be tested.
 */
export function createVisibilityCatchUp(
  view: VisibilitySource,
  onVisible: () => void,
): { dispose: () => void } {
  return view.onDidChangeVisibility((e) => {
    if (e.visible) onVisible();
  });
}

/**
 * Description-line priorities. Segments render in the order built below; when
 * the line is over budget the lowest-priority segment is dropped first, so the
 * effective drop order is context badge, branch/worktree, diff stat. Below that
 * nothing else is dropped: the activity sentence is truncated instead, and the
 * status word and the relative time are never cut. Keeping the time out of the
 * drop set is what makes a parked session still say how long it has been
 * parked, however wide the status word or the activity sentence grows.
 */
const STATUS_PRIORITY = 100;
const ACTIVITY_PRIORITY = 90;
const TIME_PRIORITY = 80;
const DIFF_PRIORITY = 60;
const BRANCH_PRIORITY = 40;
const CONTEXT_PRIORITY = 20;

const STATUS_WORDS: Record<SessionStatus, string> = {
  running: 'running',
  'needs-input': 'needs you',
  idle: 'idle',
  done: 'done',
  error: 'failed',
  unknown: '',
};

const TOKENS_PER_K = 1000;

/** Stable ids for the non-project groups, used for tree item ids and menus. */
export const PINNED_GROUP_ID = 'pinned';
export const TODAY_GROUP_ID = 'today';
export const ARCHIVED_GROUP_ID = 'archived';

export type StandaloneGroupId =
  | typeof PINNED_GROUP_ID
  | typeof TODAY_GROUP_ID
  | typeof ARCHIVED_GROUP_ID;

export type TreeNode =
  | {
      kind: 'project';
      project: ProjectRef;
      sessions: Session[];
      /** Sessions of this project that are running, waiting on input, or live-idle. */
      activeCount: number;
    }
  | {
      kind: 'group';
      id: StandaloneGroupId;
      label: string;
      description: string;
      sessions: Session[];
      expanded: boolean;
    }
  | { kind: 'session'; session: Session; groupId: string; pinned: boolean }
  | {
      kind: 'task';
      task: TaskSummary;
      session: Session;
      /**
       * The group the parent session row is rendered under. Today lists a
       * session its project group also lists, so both copies expand, and each
       * copy's task rows need ids of their own.
       */
      groupId: string;
    }
  | {
      kind: 'other-project';
      project: ProjectRef;
      /** Sessions of this project the current scope hides. */
      hiddenCount: number;
      /** How many of those hidden sessions are waiting on the user. */
      needsYouCount: number;
      /**
       * True when the project already has rows on screen — under Pinned or
       * Auto-archived — so the footer speaks only for the hidden remainder.
       */
      partlyShown: boolean;
    }
  | { kind: 'message'; text: string };

/** True when the session runs inside a managed worktree of a parent repo. */
export function isWorktreeSession(session: Session): boolean {
  return (
    session.worktreePath !== undefined &&
    session.repoRootPath !== undefined &&
    session.worktreePath !== session.repoRootPath
  );
}

/** The repo a session groups under: the parent repo for worktree sessions. */
export function sessionGroupKey(session: Session): string {
  return session.repoRootPath ?? session.project.rootPath;
}

export function relativeTime(iso: string, now: number = Date.now()): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return '';
  const minutes = Math.floor(Math.max(0, now - then) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

/**
 * Cuts to at most maxChars UTF-16 code units, ending in an ellipsis. Whole code
 * points only: slicing an emoji or other non-BMP character (common in tool
 * summaries and file paths) in half leaves a lone surrogate that VS Code draws
 * as a replacement glyph.
 */
function truncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const budget = Math.max(0, maxChars - ELLIPSIS.length);
  let out = '';
  for (const codePoint of text) {
    if (out.length + codePoint.length > budget) break;
    out += codePoint;
  }
  return `${out}${ELLIPSIS}`;
}

function flatten(text: string, maxChars: number): string {
  return truncate(text.replace(/\s+/g, ' ').trim(), maxChars);
}

interface Segment {
  text: string;
  priority: number;
}

function joinSegments(segments: readonly Segment[]): string {
  return segments.map((s) => s.text).join(DESCRIPTION_SEPARATOR);
}

function buildSegments(session: Session, now: number): Segment[] {
  const segments: Segment[] = [];
  const statusWord = STATUS_WORDS[session.status];
  if (statusWord !== '') segments.push({ text: statusWord, priority: STATUS_PRIORITY });

  // The daemon's activity sentence when it sends one; the blocking question
  // otherwise, so an older daemon still says something useful here.
  const activity = session.activity?.summary ?? session.needs;
  if (activity !== undefined && activity.trim() !== '') {
    segments.push({ text: flatten(activity, ACTIVITY_MAX_CHARS), priority: ACTIVITY_PRIORITY });
  }

  const elapsed = relativeTime(session.lastActivityAt, now);
  if (elapsed !== '') segments.push({ text: elapsed, priority: TIME_PRIORITY });

  const diff = session.diffStat;
  if (diff !== undefined && (diff.added > 0 || diff.removed > 0)) {
    segments.push({
      text: `+${diff.added} ${MINUS_SIGN}${diff.removed}`,
      priority: DIFF_PRIORITY,
    });
  }

  if (isWorktreeSession(session)) {
    // TreeItem.description renders plain text (no codicons), so the worktree
    // badge is a text prefix on the branch name.
    const label = session.gitBranch ?? basename(session.worktreePath ?? '');
    segments.push({ text: `worktree ${label}`, priority: BRANCH_PRIORITY });
  } else if (session.gitBranch !== undefined && session.gitBranch !== '') {
    segments.push({ text: session.gitBranch, priority: BRANCH_PRIORITY });
  }

  if (session.contextUsage !== undefined) {
    const thousands = Math.round(session.contextUsage.usedTokens / TOKENS_PER_K);
    segments.push({ text: `${thousands}k`, priority: CONTEXT_PRIORITY });
  }
  return segments;
}

/**
 * The one description line a native tree item allows, composed status-first and
 * trimmed to DESCRIPTION_MAX_CHARS by the priority rules documented above.
 */
export function composeSessionDescription(session: Session, now: number = Date.now()): string {
  const segments = buildSegments(session, now);
  while (joinSegments(segments).length > DESCRIPTION_MAX_CHARS) {
    const droppable = segments.filter((s) => s.priority < TIME_PRIORITY);
    if (droppable.length === 0) break;
    const lowest = droppable.reduce((a, b) => (b.priority < a.priority ? b : a));
    segments.splice(segments.indexOf(lowest), 1);
  }

  const line = joinSegments(segments);
  if (line.length <= DESCRIPTION_MAX_CHARS) return line;

  const activity = segments.find((s) => s.priority === ACTIVITY_PRIORITY);
  if (activity !== undefined) {
    const overflow = line.length - DESCRIPTION_MAX_CHARS;
    const target = Math.max(ACTIVITY_MIN_CHARS, activity.text.length - overflow);
    activity.text = flatten(activity.text, target);
    const trimmed = joinSegments(segments);
    if (trimmed.length <= DESCRIPTION_MAX_CHARS) return trimmed;
    return truncate(trimmed, DESCRIPTION_MAX_CHARS);
  }
  return truncate(line, DESCRIPTION_MAX_CHARS);
}

// ---------------------------------------------------------------------------
// Task rows (D6): the delegated work under a session row.
// ---------------------------------------------------------------------------

/**
 * Badges for the task kinds that exist today. A kind this build has never
 * heard of — the detached jobs of the M3 substrate, or anything else added
 * later — falls back to an upper-cased form of the kind string rather than
 * rendering blank or being filtered out, so a newer daemon's rows still say
 * what they are against an older extension.
 */
const TASK_KIND_BADGES: Record<string, string> = {
  subagent: 'SUB',
  'tool-run': 'RUN',
};

/** Longest fallback badge derived from an unknown kind string. */
const TASK_BADGE_MAX_CHARS = 4;

const TASK_STATE_WORDS: Record<TaskState, string> = {
  running: 'running',
  ok: 'done',
  error: 'failed',
  stopped: 'stopped',
};

/** Character budget for a task row's description, matching the session rows. */
const TASK_DESCRIPTION_MAX_CHARS = DESCRIPTION_MAX_CHARS;

/** Raw cap on a task's live detail before the budget rules see it. */
const TASK_DETAIL_MAX_CHARS = 40;

/** The detail is never squeezed below this before other cuts apply. */
const TASK_DETAIL_MIN_CHARS = 12;

const TASK_STATE_PRIORITY = 100;
const TASK_DETAIL_PRIORITY = 90;
const TASK_ELAPSED_PRIORITY = 80;
const TASK_STEPS_PRIORITY = 60;
const TASK_TOKENS_PRIORITY = 40;

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;

/** Order tasks render in: whatever is still running, then everything settled. */
const TASK_STATE_ORDER: Record<TaskState, number> = {
  running: 0,
  error: 1,
  stopped: 2,
  ok: 3,
};

/** The badge shown at the head of a task row's label. */
export function taskKindBadge(kind: string): string {
  return TASK_KIND_BADGES[kind] ?? truncate(kind.toUpperCase(), TASK_BADGE_MAX_CHARS);
}

/** Elapsed wall time in the compact form the row has space for. */
export function formatTaskElapsed(elapsedMs: number): string {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return '';
  if (elapsedMs < MINUTE_MS) return `${Math.floor(elapsedMs / SECOND_MS)}s`;
  if (elapsedMs < HOUR_MS) return `${Math.floor(elapsedMs / MINUTE_MS)}m`;
  return `${Math.floor(elapsedMs / HOUR_MS)}h`;
}

/**
 * The tasks a session row expands into.
 *
 * Absent tasks and an empty array both produce no rows, but they are different
 * facts: absent means no runner is attached and nothing is being watched, so
 * the session's delegated work is simply unknown; empty means a runner is
 * watching and has nothing to report. Neither gets a chevron — an unknown must
 * not be drawn as a zero — and hasTaskRows is what the render layer asks.
 *
 * Retention is the daemon's to decide: it reports what its runner is driving
 * or has driven this process lifetime, and this shows all of it rather than
 * filtering settled tasks out, so a task that just finished does not vanish
 * from under the user mid-glance.
 */
export function sessionTaskRows(session: Session): TaskSummary[] {
  if (session.tasks === undefined) return [];
  return [...session.tasks].sort(
    (a, b) => (TASK_STATE_ORDER[a.state] ?? 0) - (TASK_STATE_ORDER[b.state] ?? 0),
  );
}

/** True when the session row should offer a chevron to expand its task rows. */
export function hasTaskRows(session: Session): boolean {
  return session.tasks !== undefined && session.tasks.length > 0;
}

/** Label for a task row: the kind badge, then the task's own fixed label. */
export function composeTaskLabel(task: TaskSummary): string {
  return `${taskKindBadge(task.kind)} ${task.label}`;
}

function buildTaskSegments(task: TaskSummary): Segment[] {
  const segments: Segment[] = [];
  const stateWord = TASK_STATE_WORDS[task.state];
  if (stateWord !== undefined && stateWord !== '') {
    segments.push({ text: stateWord, priority: TASK_STATE_PRIORITY });
  }

  // What the task is doing right now: its own sub-step when the substrate
  // reports one, the tool it last reached for otherwise.
  const detail = task.detail ?? task.lastToolName;
  if (detail !== undefined && detail.trim() !== '') {
    segments.push({ text: flatten(detail, TASK_DETAIL_MAX_CHARS), priority: TASK_DETAIL_PRIORITY });
  }

  if (task.elapsedMs !== undefined) {
    const elapsed = formatTaskElapsed(task.elapsedMs);
    if (elapsed !== '') segments.push({ text: elapsed, priority: TASK_ELAPSED_PRIORITY });
  }

  if (task.stepCount !== undefined) {
    segments.push({ text: plural(task.stepCount, 'step'), priority: TASK_STEPS_PRIORITY });
  }

  if (task.tokens !== undefined) {
    const text =
      task.tokens >= TOKENS_PER_K
        ? `${Math.round(task.tokens / TOKENS_PER_K)}k tokens`
        : `${task.tokens} tokens`;
    segments.push({ text, priority: TASK_TOKENS_PRIORITY });
  }
  return segments;
}

/**
 * The description line for a task row. A task row is a child, so it has a
 * line of its own and none of this competes with the parent session's budget.
 * Drop order is tokens, then step count; state and elapsed are never dropped,
 * and the live detail is truncated rather than removed.
 */
export function composeTaskDescription(task: TaskSummary): string {
  const segments = buildTaskSegments(task);
  while (joinSegments(segments).length > TASK_DESCRIPTION_MAX_CHARS) {
    const droppable = segments.filter((s) => s.priority < TASK_ELAPSED_PRIORITY);
    if (droppable.length === 0) break;
    const lowest = droppable.reduce((a, b) => (b.priority < a.priority ? b : a));
    segments.splice(segments.indexOf(lowest), 1);
  }

  const line = joinSegments(segments);
  if (line.length <= TASK_DESCRIPTION_MAX_CHARS) return line;

  const detail = segments.find((s) => s.priority === TASK_DETAIL_PRIORITY);
  if (detail !== undefined) {
    const overflow = line.length - TASK_DESCRIPTION_MAX_CHARS;
    const target = Math.max(TASK_DETAIL_MIN_CHARS, detail.text.length - overflow);
    detail.text = flatten(detail.text, target);
    const trimmed = joinSegments(segments);
    if (trimmed.length <= TASK_DESCRIPTION_MAX_CHARS) return trimmed;
    return truncate(trimmed, TASK_DESCRIPTION_MAX_CHARS);
  }
  return truncate(line, TASK_DESCRIPTION_MAX_CHARS);
}

/**
 * Client-side auto-archive heuristic: a session barely used, that changed
 * nothing, and has been quiet for over a day. A session counts as trivial only
 * when the human barely drove it AND the assistant barely responded; a few
 * slash commands can drive a long, substantial session, so a low turnCount on
 * its own proves nothing. turnCount, assistantTurnCount and diffStat must all
 * be present and prove the case — an older daemon that sends none of them
 * leaves every session unarchived, since absence of evidence is not evidence
 * of a short session.
 */
export function shouldAutoArchive(session: Session, now: number = Date.now()): boolean {
  if (ACTIVE_STATUSES.has(session.status)) return false;
  if (session.turnCount === undefined || session.turnCount >= ARCHIVE_MAX_TURNS) return false;
  if (
    session.assistantTurnCount === undefined ||
    session.assistantTurnCount >= ARCHIVE_MAX_ASSISTANT_TURNS
  ) {
    return false;
  }
  const diff = session.diffStat;
  if (diff === undefined) return false;
  if (diff.added > 0 || diff.removed > 0 || diff.files > 0) return false;
  const then = Date.parse(session.lastActivityAt);
  if (Number.isNaN(then)) return false;
  return now - then >= ARCHIVE_MIN_AGE_MS;
}

function isUnderRoot(path: string, root: string): boolean {
  return path === root || path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);
}

function isInWorkspace(session: Session, workspaceRoots: readonly string[]): boolean {
  const candidates = [session.project.rootPath, session.repoRootPath, session.worktreePath].filter(
    (p): p is string => p !== undefined,
  );
  return workspaceRoots.some((root) => candidates.some((path) => isUnderRoot(path, root)));
}

function matchesScope(
  session: Session,
  scope: SessionScope,
  workspaceRoots: readonly string[],
): boolean {
  switch (scope) {
    case 'active':
      return ACTIVE_STATUSES.has(session.status);
    case 'workspace':
      // With no folder open there is nothing to scope to; showing everything
      // beats blanking the view.
      return workspaceRoots.length === 0 || isInWorkspace(session, workspaceRoots);
    case 'all':
      return true;
  }
}

function isSameDay(iso: string, now: number): boolean {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return false;
  const a = new Date(then);
  const b = new Date(now);
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function lastActivity(sessions: readonly Session[]): number {
  return sessions.reduce((newest, s) => {
    const at = Date.parse(s.lastActivityAt);
    return Number.isNaN(at) ? newest : Math.max(newest, at);
  }, 0);
}

function countActive(sessions: readonly Session[]): number {
  return sessions.filter((s) => ACTIVE_STATUSES.has(s.status)).length;
}

function countNeedsYou(sessions: readonly Session[]): number {
  return sessions.filter((s) => s.status === 'needs-input').length;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

interface ProjectGroup {
  project: ProjectRef;
  sessions: Session[];
}

/** Groups sessions by repo root, preferring a real ProjectRef over a synthesized one. */
function groupByProject(sessions: readonly Session[]): ProjectGroup[] {
  const byProject = new Map<string, ProjectGroup>();
  for (const session of sessions) {
    const key = sessionGroupKey(session);
    let group = byProject.get(key);
    if (group === undefined) {
      const project: ProjectRef =
        session.project.rootPath === key
          ? session.project
          : { rootPath: key, name: basename(key) };
      group = { project, sessions: [] };
      byProject.set(key, group);
    } else if (session.project.rootPath === key) {
      group.project = session.project;
    }
    group.sessions.push(session);
  }
  return [...byProject.values()].sort((a, b) => lastActivity(b.sessions) - lastActivity(a.sessions));
}

export interface BuildTreeOptions {
  sessions: readonly Session[];
  pinnedSessionIds: readonly string[];
  scope: SessionScope;
  workspaceRoots: readonly string[];
  now?: number;
}

/**
 * Top-level rows of the sessions view.
 *
 * A session is listed once, except in Today: Pinned and Auto-archived take it
 * out of its project group (a pin is a deliberate relocation, an archive is a
 * hide), while Today is a cross-project shortcut that deliberately lists the
 * session again under its project. Pinned and archived sessions never appear
 * in Today.
 */
export function buildSessionTree(options: BuildTreeOptions): TreeNode[] {
  const now = options.now ?? Date.now();
  const { scope, workspaceRoots } = options;
  const pinnedIds = new Set(options.pinnedSessionIds);

  const ordered = [...options.sessions].sort(
    (a, b) => Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt),
  );
  const visible = ordered.filter((s) => matchesScope(s, scope, workspaceRoots));
  const hidden = ordered.filter((s) => !matchesScope(s, scope, workspaceRoots));

  const pinned = visible.filter((s) => pinnedIds.has(s.sessionId));
  const rest = visible.filter((s) => !pinnedIds.has(s.sessionId));
  const archived = rest.filter((s) => shouldAutoArchive(s, now));
  const live = rest.filter((s) => !shouldAutoArchive(s, now));
  const today = live.filter((s) => isSameDay(s.lastActivityAt, now));

  const nodes: TreeNode[] = [];
  if (pinned.length > 0) {
    nodes.push({
      kind: 'group',
      id: PINNED_GROUP_ID,
      label: 'Pinned',
      description: `${pinned.length}`,
      sessions: pinned,
      expanded: true,
    });
  }
  if (today.length > 0) {
    nodes.push({
      kind: 'group',
      id: TODAY_GROUP_ID,
      label: 'Today',
      description: `${today.length} · also in their projects`,
      sessions: today,
      expanded: true,
    });
  }
  for (const group of groupByProject(live)) {
    nodes.push({
      kind: 'project',
      project: group.project,
      sessions: group.sessions,
      activeCount: countActive(group.sessions),
    });
  }
  if (archived.length > 0) {
    nodes.push({
      kind: 'group',
      id: ARCHIVED_GROUP_ID,
      label: 'Auto-archived',
      description: `${archived.length}`,
      sessions: archived,
      expanded: false,
    });
  }
  // Footers stand in for projects with no header row of their own. Only the
  // project groups carry a header, so the keys come from `live`: a project
  // whose only visible sessions are pinned or auto-archived still needs a
  // footer, or its hidden sessions go unaccounted for.
  const shownKeys = new Set(live.map(sessionGroupKey));
  // A project can also be on screen through the Pinned or Auto-archived
  // groups. That still leaves its hidden sessions unaccounted for, so the
  // footer stays — but it says "more hidden", since the row above is about
  // the remainder rather than the whole project.
  const elsewhereKeys = new Set([...pinned, ...archived].map(sessionGroupKey));
  for (const group of groupByProject(hidden)) {
    if (shownKeys.has(group.project.rootPath)) continue;
    nodes.push({
      kind: 'other-project',
      project: group.project,
      hiddenCount: group.sessions.length,
      needsYouCount: countNeedsYou(group.sessions),
      partlyShown: elsewhereKeys.has(group.project.rootPath),
    });
  }
  // A filter that left no sessions on screen must say so; footer rows alone
  // would read as a broken tree.
  const showsSessions = nodes.some((n) => n.kind === 'group' || n.kind === 'project');
  if (!showsSessions && ordered.length > 0) {
    nodes.unshift({
      kind: 'message',
      text: `${plural(ordered.length, 'session')} hidden by the ${SCOPE_LABELS[scope]} filter`,
    });
  }
  return nodes;
}

/** Description for an other-projects footer row. */
export function otherProjectDescription(node: {
  hiddenCount: number;
  needsYouCount: number;
  partlyShown?: boolean;
}): string {
  const parts = [`${node.hiddenCount}${node.partlyShown === true ? ' more' : ''} hidden`];
  if (node.needsYouCount > 0) parts.push(`${node.needsYouCount} need you`);
  return parts.join(DESCRIPTION_SEPARATOR);
}

/** Description for a project header row. */
export function projectDescription(node: { sessions: readonly Session[]; activeCount: number }): string {
  if (node.activeCount === 0) return `${node.sessions.length}`;
  return `${node.activeCount} active${DESCRIPTION_SEPARATOR}${node.sessions.length}`;
}
