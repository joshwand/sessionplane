// Shaping rules for the sessions view: scope filtering, project grouping, the
// auto-archive heuristic, relative time, and the task rows a session expands
// into. The extension host and the sidebar webview both render from these, so
// the module depends on nothing but the protocol types — no vscode, and no node
// builtins, since a webview bundle has neither.

import type { ProjectRef, Session, SessionStatus, TaskSummary, TaskState } from '@sessionplane/protocol';

/** Scopes the sessions view can be filtered to. */
export const SESSION_SCOPES = ['active', 'today', 'workspace', 'all'] as const;
export type SessionScope = (typeof SESSION_SCOPES)[number];

export const SCOPE_LABELS: Record<SessionScope, string> = {
  active: 'Active',
  today: 'Today',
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

/** True when a session is still in play: running, waiting on the user, or live and idle. */
export function isActiveSession(session: Session): boolean {
  return ACTIVE_STATUSES.has(session.status);
}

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

/** Separator between the segments of a composed description line. */
export const DESCRIPTION_SEPARATOR = ' · ';

export const ELLIPSIS = '…';

/**
 * Minus sign for a diff stat (U+2212), matching the design mock's "+312 −44".
 * A hyphen-minus is narrower than the plus it pairs with, so columns of counts
 * fail to line up in the monospace meta line the stat renders in.
 */
export const MINUS_SIGN = '−';

/** "+312 −44", or undefined when the session changed nothing worth saying. */
export function formatDiffStat(
  diffStat: { added: number; removed: number } | undefined,
): string | undefined {
  if (diffStat === undefined) return undefined;
  if (diffStat.added === 0 && diffStat.removed === 0) return undefined;
  return `+${diffStat.added} ${MINUS_SIGN}${diffStat.removed}`;
}

// ---------------------------------------------------------------------------
// Path helpers, standing in for node:path's basename and sep. A webview bundle
// has no node builtins, and the renderer's own platform is not necessarily the
// platform the paths came from: the daemon reports absolute paths in the host's
// syntax. So the syntax is read off the path itself rather than assumed.
//
// A backslash is a separator only in a Windows-shaped path — one with a drive
// letter (`C:\repos`) or a UNC (`\\server\share`) prefix. Treating it as a
// separator everywhere would misread a directory legally named `foo\bar` on
// macOS or Linux, both as a basename ("bar" rather than "foo\bar") and as a
// containment test (`/repos/a\b` reading as a child of `/repos/a`).
// ---------------------------------------------------------------------------

/** Drive-letter (`C:`) or UNC (`\\`) prefix: the two Windows path shapes. */
const WINDOWS_PATH_PREFIX = /^(?:[A-Za-z]:|\\\\)/;

/** A drive letter with nothing after it once separators are trimmed. */
const DRIVE_ROOT = /^[A-Za-z]:$/;

const POSIX_TRAILING_SEPARATORS = /\/+$/;
const WINDOWS_TRAILING_SEPARATORS = /[\\/]+$/;

function isWindowsShaped(path: string): boolean {
  return WINDOWS_PATH_PREFIX.test(path);
}

/**
 * Final segment of a path, with any trailing separators ignored.
 *
 * Root paths are deliberately not node's answer. node:path returns '' for '/'
 * and for 'C:\', because it strips the trailing separator and finds nothing
 * left. These names are rendered as project headings, and a blank heading names
 * nothing, so a path that is only a root reports itself: '/' stays '/' and
 * 'C:\' stays 'C:\'.
 */
export function pathBasename(path: string): string {
  const windows = isWindowsShaped(path);
  const trimmed = path.replace(
    windows ? WINDOWS_TRAILING_SEPARATORS : POSIX_TRAILING_SEPARATORS,
    '',
  );
  // Nothing but separators, or a bare drive letter: the path is its own root.
  if (trimmed === '' || DRIVE_ROOT.test(trimmed)) return path;
  const slash = trimmed.lastIndexOf('/');
  const backslash = windows ? trimmed.lastIndexOf('\\') : -1;
  const cut = Math.max(slash, backslash);
  return cut === -1 ? trimmed : trimmed.slice(cut + 1);
}

/** True when path is root itself or sits beneath it. */
export function isUnderRoot(path: string, root: string): boolean {
  if (path === root) return true;
  const windows = isWindowsShaped(root) || isWindowsShaped(path);
  const trimmed = root.replace(
    windows ? WINDOWS_TRAILING_SEPARATORS : POSIX_TRAILING_SEPARATORS,
    '',
  );
  const separators = windows ? ['/', '\\'] : ['/'];
  return separators.some((separator) => path.startsWith(`${trimmed}${separator}`));
}

/**
 * Cuts to at most maxChars UTF-16 code units, ending in an ellipsis. Whole code
 * points only: slicing an emoji or other non-BMP character (common in tool
 * summaries and file paths) in half leaves a lone surrogate that the renderer
 * draws as a replacement glyph.
 */
export function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const budget = Math.max(0, maxChars - ELLIPSIS.length);
  let out = '';
  for (const codePoint of text) {
    if (out.length + codePoint.length > budget) break;
    out += codePoint;
  }
  return `${out}${ELLIPSIS}`;
}

/** Collapses whitespace to single spaces, then truncates. */
export function flattenText(text: string, maxChars: number): string {
  return truncateText(text.replace(/\s+/g, ' ').trim(), maxChars);
}

/** Stable ids for the non-project groups, used for row ids and menus. */
export const PINNED_GROUP_ID = 'pinned';
export const TODAY_GROUP_ID = 'today';
export const ARCHIVED_GROUP_ID = 'archived';

// ---------------------------------------------------------------------------
// Time subgroups (B-sidebar-time-subgroups): under the All scope, a project
// group's sessions are further split by how long ago they were last active,
// newest bucket first. This only ever applies inside a project group — the
// standalone Pinned and Auto-archived groups, and every scope other than All,
// keep sessions listed directly under their group header.
// ---------------------------------------------------------------------------

/** Stable ids for the time buckets, used for row ids and default expansion. */
export const TIME_BUCKET_TODAY = 'today';
export const TIME_BUCKET_YESTERDAY = 'yesterday';
export const TIME_BUCKET_WEEK = 'this-week';
export const TIME_BUCKET_MONTH = 'this-month';
export const TIME_BUCKET_OLDER = 'older';

/** Every bucket, newest first — the order both the id list and the rows follow. */
export const TIME_BUCKET_IDS = [
  TIME_BUCKET_TODAY,
  TIME_BUCKET_YESTERDAY,
  TIME_BUCKET_WEEK,
  TIME_BUCKET_MONTH,
  TIME_BUCKET_OLDER,
] as const;

export type TimeBucketId = (typeof TIME_BUCKET_IDS)[number];

export const TIME_BUCKET_LABELS: Record<TimeBucketId, string> = {
  [TIME_BUCKET_TODAY]: 'Today',
  [TIME_BUCKET_YESTERDAY]: 'Yesterday',
  [TIME_BUCKET_WEEK]: 'This week',
  [TIME_BUCKET_MONTH]: 'This month',
  [TIME_BUCKET_OLDER]: 'Older',
};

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
      /** Sessions of this project waiting on the user, for the collapsed-group rollup. */
      needsYouCount: number;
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
       * Archived — so the footer speaks only for the hidden remainder.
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

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;

/**
 * Order tasks render in: whatever is still running, then everything the
 * substrate watched end, then the rows recovered from a sidecar on disk. A
 * 'closed' row is the coldest thing in the list — nobody watched it end and it
 * may be from a run that finished days ago — so it sorts behind the outcomes
 * this daemon actually saw.
 */
const TASK_STATE_ORDER: Record<TaskState, number> = {
  running: 0,
  error: 1,
  stopped: 2,
  ok: 3,
  closed: 4,
};

/** The badge shown at the head of a task row's label. */
export function taskKindBadge(kind: string): string {
  return TASK_KIND_BADGES[kind] ?? truncateText(kind.toUpperCase(), TASK_BADGE_MAX_CHARS);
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
 * from under the user mid-glance. The list is not live-only either: with no
 * runner reporting, the daemon derives rows from the subagent sidecars on
 * disk, and those arrive as 'closed' with `origin: 'transcript'`.
 *
 * A tool run is the one exception to "shows all of it": it has no sidecar
 * and nothing else in the tree names it once it exits, so a settled one
 * would sit in the list forever with no way to tell it apart from a task
 * still worth looking at. It appears only while running and drops out of
 * the row list the moment it settles; a subagent row is never affected by
 * this rule.
 */
export function sessionTaskRows(session: Session): TaskSummary[] {
  if (session.tasks === undefined) return [];
  return [...session.tasks]
    .filter((task) => task.kind !== 'tool-run' || task.state === 'running')
    .sort((a, b) => (TASK_STATE_ORDER[a.state] ?? 0) - (TASK_STATE_ORDER[b.state] ?? 0));
}

/** True when the session row should offer a chevron to expand its task rows. */
export function hasTaskRows(session: Session): boolean {
  return session.tasks !== undefined && sessionTaskRows(session).length > 0;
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

function isInWorkspace(session: Session, workspaceRoots: readonly string[]): boolean {
  const candidates = [session.project.rootPath, session.repoRootPath, session.worktreePath].filter(
    (p): p is string => p !== undefined,
  );
  return workspaceRoots.some((root) => candidates.some((path) => isUnderRoot(path, root)));
}

/**
 * The clock is a parameter rather than read here: "today" is a question about
 * the moment the tree was built, and every session in one rebuild has to be
 * asked against the same instant, or a list built across midnight answers
 * inconsistently. It is also what lets the tests pin a date.
 */
function matchesScope(
  session: Session,
  scope: SessionScope,
  workspaceRoots: readonly string[],
  now: number,
): boolean {
  switch (scope) {
    case 'active':
      return ACTIVE_STATUSES.has(session.status);
    case 'today':
      return isTodaySession(session, now);
    case 'workspace':
      // With no folder open there is nothing to scope to; showing everything
      // beats blanking the view.
      return workspaceRoots.length === 0 || isInWorkspace(session, workspaceRoots);
    case 'all':
      return true;
  }
}

/**
 * True when the session was last active on the same local calendar day as
 * `now`. Exported so the chip row can count the scope without re-deriving the
 * rule the filter uses.
 */
export function isTodaySession(session: Session, now: number): boolean {
  return isSameDay(session.lastActivityAt, now);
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

/** Local midnight of the day `ms` falls in, as a Date rather than a timestamp. */
function startOfLocalDay(ms: number): Date {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/**
 * Whole local calendar days between two local-midnight Dates, `a` minus `b`.
 * Divided from the millisecond difference rather than compared field by
 * field, but rounded rather than floored: a spring-forward or fall-back
 * transition between the two midnights makes the raw difference 23 or 25
 * hours, and a day that is not exactly 24h must still count as one day.
 */
function daysBetween(a: Date, b: Date): number {
  return Math.round((a.getTime() - b.getTime()) / DAY_MS);
}

/**
 * The week a time bucket treats as "this week": Monday through Sunday, the
 * ISO 8601 convention, rather than the Sunday-start week some US calendar
 * widgets use. Chosen because it has no other basis to prefer one over the
 * other, and ISO 8601 is the one already in play elsewhere in this file
 * (timestamps are parsed and emitted in it).
 */
function startOfLocalWeek(localMidnight: Date): Date {
  // getDay(): 0 = Sunday .. 6 = Saturday. Days since the most recent Monday,
  // treating Sunday as 6 days after it rather than as day 0 of a new week.
  const daysSinceMonday = (localMidnight.getDay() + 6) % 7;
  const start = new Date(localMidnight);
  start.setDate(start.getDate() - daysSinceMonday);
  return start;
}

/**
 * Which time bucket a session's last activity falls into, keyed off local
 * calendar boundaries — the same notion of "day" `isTodaySession` uses for
 * sessions whose activity day is not later than today.
 *
 * A session with no parseable `lastActivityAt` falls back to Older: there is
 * nothing to place it more precisely by, and Older is the bucket that
 * already means "no stronger claim than this".
 *
 * A session timestamped in the future (clock skew between the machine that
 * wrote it and the one reading it) is placed in Today rather than Older.
 * Every session has to land in some bucket, and a future timestamp is still
 * the most recently active thing in the list, so burying it in Older would
 * hide it below sessions that are actually less recent. This is a deliberate
 * divergence from `isTodaySession` / `isSameDay`, which answer a narrower
 * question — "did this happen today" — and exclude a future day from that
 * scope; the bucket instead has to place every session somewhere and puts
 * the future alongside the newest.
 */
export function sessionTimeBucket(session: Session, now: number): TimeBucketId {
  const then = Date.parse(session.lastActivityAt);
  if (Number.isNaN(then)) return TIME_BUCKET_OLDER;
  const today = startOfLocalDay(now);
  const activityDay = startOfLocalDay(then);
  if (activityDay.getTime() >= today.getTime()) return TIME_BUCKET_TODAY;
  const age = daysBetween(today, activityDay);
  if (age === 1) return TIME_BUCKET_YESTERDAY;
  const weekStart = startOfLocalWeek(today);
  if (activityDay.getTime() >= weekStart.getTime()) return TIME_BUCKET_WEEK;
  if (
    activityDay.getFullYear() === today.getFullYear() &&
    activityDay.getMonth() === today.getMonth()
  ) {
    return TIME_BUCKET_MONTH;
  }
  return TIME_BUCKET_OLDER;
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

/** "1 session" / "3 sessions". */
export function plural(count: number, noun: string): string {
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
          : { rootPath: key, name: pathBasename(key) };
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
  /**
   * Sessions the user manually archived, overriding the heuristic below
   * regardless of what it would otherwise decide. Archiving wins over
   * pinning: a manually archived session is pulled out of Pinned too.
   */
  archivedSessionIds?: readonly string[];
  /**
   * Sessions the user manually exempted from auto-archive. Unlike
   * `archivedSessionIds`, this does not itself relocate a session — it only
   * keeps `shouldAutoArchive` from doing so — so a session named here still
   * appears in its normal project group.
   */
  unarchivedSessionIds?: readonly string[];
  /**
   * Whether to emit the Today shortcut group above the project groups.
   *
   * The webview sidebar passes false. Mock 4a groups purely by project, and
   * the project groups already come back most-recently-active first, which is
   * the recency Today was there to serve — so in the sidebar Today only listed
   * a session twice.
   *
   * Nothing in this build passes true: the sidebar is the only renderer, and
   * it groups by project. The option and its default stay because the group is
   * a grouping model rather than dead code — a caller that wants a
   * cross-project recency shortcut asks for it.
   */
  includeTodayGroup?: boolean;
}

/**
 * Top-level rows of the sessions view.
 *
 * A session is listed once, except in Today: Pinned and Archived take it out
 * of its project group (a pin is a deliberate relocation, an archive is a
 * hide), while Today is a cross-project shortcut that deliberately lists the
 * session again under its project. Pinned and archived sessions never appear
 * in Today. Archived here means either the user archived the session
 * directly or the auto-archive heuristic did, without the user exempting it.
 */
export function buildSessionTree(options: BuildTreeOptions): TreeNode[] {
  const now = options.now ?? Date.now();
  const { scope, workspaceRoots } = options;
  const pinnedIds = new Set(options.pinnedSessionIds);
  const manuallyArchivedIds = new Set(options.archivedSessionIds ?? []);
  const exemptIds = new Set(options.unarchivedSessionIds ?? []);
  const isArchived = (s: Session): boolean =>
    manuallyArchivedIds.has(s.sessionId) ||
    (shouldAutoArchive(s, now) && !exemptIds.has(s.sessionId));

  const ordered = [...options.sessions].sort(
    (a, b) => Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt),
  );
  const visible = ordered.filter((s) => matchesScope(s, scope, workspaceRoots, now));
  const hidden = ordered.filter((s) => !matchesScope(s, scope, workspaceRoots, now));

  // Archive wins over pin: split it out first, so a manually archived pinned
  // session is pulled out of Pinned rather than shown in both.
  const archived = visible.filter((s) => isArchived(s));
  const unarchived = visible.filter((s) => !isArchived(s));
  const pinned = unarchived.filter((s) => pinnedIds.has(s.sessionId));
  const live = unarchived.filter((s) => !pinnedIds.has(s.sessionId));
  const today =
    options.includeTodayGroup === false
      ? []
      : live.filter((s) => isSameDay(s.lastActivityAt, now));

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
      needsYouCount: countNeedsYou(group.sessions),
    });
  }
  if (archived.length > 0) {
    nodes.push({
      kind: 'group',
      id: ARCHIVED_GROUP_ID,
      label: 'Archived',
      description: `${archived.length}`,
      sessions: archived,
      expanded: false,
    });
  }
  // Footers stand in for projects with no header row of their own. Only the
  // project groups carry a header, so the keys come from `live`: a project
  // whose only visible sessions are pinned or archived still needs a
  // footer, or its hidden sessions go unaccounted for.
  const shownKeys = new Set(live.map(sessionGroupKey));
  // A project can also be on screen through the Pinned or Archived groups.
  // That still leaves its hidden sessions unaccounted for, so the footer
  // stays — but it says "more hidden", since the row above is about the
  // remainder rather than the whole project.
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
  const rollup = needsYouRollup(node.needsYouCount);
  if (rollup !== undefined) parts.push(rollup);
  return parts.join(DESCRIPTION_SEPARATOR);
}

/**
 * "1 needs you" / "2 need you": the attention rollup a collapsed group carries
 * so work waiting behind it is still visible. Undefined when nothing waits.
 */
export function needsYouRollup(count: number): string | undefined {
  if (count <= 0) return undefined;
  return `${count} need${count === 1 ? 's' : ''} you`;
}

/** Description for a project header row. */
export function projectDescription(node: {
  sessions: readonly Session[];
  activeCount: number;
}): string {
  if (node.activeCount === 0) return `${node.sessions.length}`;
  return `${node.activeCount} active${DESCRIPTION_SEPARATOR}${node.sessions.length}`;
}
