// Shape of the sessions tree: scope filtering, grouping, the auto-archive
// heuristic, and the single description line each session row gets. Kept free
// of vscode imports so it can be unit-tested directly; tree.ts turns the nodes
// this module returns into TreeItems.

import { basename, sep } from 'node:path';

import type { ProjectRef, Session, SessionStatus } from '@vsagent/protocol';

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
/** Auto-archive: last activity at least this long ago. */
const ARCHIVE_MIN_AGE_MS = DAY_MS;

/**
 * Character budget for a session row's description. Native tree items give one
 * label line plus one description line, so everything below the title competes
 * for this budget.
 */
const DESCRIPTION_MAX_CHARS = 72;

/** Raw cap on the activity sentence before the budget rules see it. */
const ACTIVITY_MAX_CHARS = 56;

/** The activity sentence is never squeezed below this before other cuts apply. */
const ACTIVITY_MIN_CHARS = 20;

const DESCRIPTION_SEPARATOR = ' · ';

const ELLIPSIS = '…';

/**
 * Description-line priorities. Segments render in the order built below; when
 * the line is over budget the lowest-priority segment is dropped first, so the
 * effective drop order is context badge, branch/worktree, diff stat, relative
 * time. The activity sentence is truncated rather than dropped, and the status
 * word is never cut.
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
      kind: 'other-project';
      project: ProjectRef;
      /** Sessions of this project the current scope hides. */
      hiddenCount: number;
      /** How many of those hidden sessions are waiting on the user. */
      needsYouCount: number;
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

function flatten(text: string, maxChars: number): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxChars) return collapsed;
  return `${collapsed.slice(0, maxChars - 1)}${ELLIPSIS}`;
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
    segments.push({ text: `+${diff.added} -${diff.removed}`, priority: DIFF_PRIORITY });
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
    const droppable = segments.filter((s) => s.priority < ACTIVITY_PRIORITY);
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
    return `${trimmed.slice(0, DESCRIPTION_MAX_CHARS - 1)}${ELLIPSIS}`;
  }
  return `${line.slice(0, DESCRIPTION_MAX_CHARS - 1)}${ELLIPSIS}`;
}

/**
 * Client-side auto-archive heuristic: a session barely used, that changed
 * nothing, and has been quiet for over a day. Both turnCount and diffStat must
 * be present and prove the case — an older daemon that sends neither leaves
 * every session unarchived, since absence of evidence is not evidence of a
 * short session.
 */
export function shouldAutoArchive(session: Session, now: number = Date.now()): boolean {
  if (ACTIVE_STATUSES.has(session.status)) return false;
  if (session.turnCount === undefined || session.turnCount >= ARCHIVE_MAX_TURNS) return false;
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
  // Footers stand in for projects the filter hid entirely; a project already on
  // screen does not also get one.
  const shownKeys = new Set(visible.map(sessionGroupKey));
  for (const group of groupByProject(hidden)) {
    if (shownKeys.has(group.project.rootPath)) continue;
    nodes.push({
      kind: 'other-project',
      project: group.project,
      hiddenCount: group.sessions.length,
      needsYouCount: countNeedsYou(group.sessions),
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
}): string {
  const parts = [`${node.hiddenCount} hidden`];
  if (node.needsYouCount > 0) parts.push(`${node.needsYouCount} need you`);
  return parts.join(DESCRIPTION_SEPARATOR);
}

/** Description for a project header row. */
export function projectDescription(node: { sessions: readonly Session[]; activeCount: number }): string {
  if (node.activeCount === 0) return `${node.sessions.length}`;
  return `${node.activeCount} active${DESCRIPTION_SEPARATOR}${node.sessions.length}`;
}
