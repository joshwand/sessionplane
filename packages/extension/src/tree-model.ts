// Host-side presentation for the native sessions tree: the single description
// line a TreeItem allows, plus the timing helpers the view container needs.
// The shaping rules themselves (scope, grouping, auto-archive, task rows) live
// in the @vsagent/session-view package so the sidebar webview can render
// from the same logic; this file re-exports them so tree.ts and the existing
// tests keep one import site. Kept free of vscode imports so it can be
// unit-tested directly.

import type { Session, SessionStatus, TaskSummary, TaskState } from '@vsagent/protocol';
import {
  DESCRIPTION_SEPARATOR,
  flattenText,
  formatTaskElapsed,
  isWorktreeSession,
  MINUS_SIGN,
  pathBasename,
  plural,
  relativeTime,
  taskKindBadge,
  truncateText,
} from '@vsagent/session-view';

export {
  ARCHIVED_GROUP_ID,
  buildSessionTree,
  DEFAULT_SCOPE,
  formatTaskElapsed,
  hasTaskRows,
  isWorktreeSession,
  otherProjectDescription,
  PINNED_GROUP_ID,
  projectDescription,
  relativeTime,
  SCOPE_LABELS,
  SESSION_SCOPES,
  sessionGroupKey,
  sessionTaskRows,
  shouldAutoArchive,
  taskKindBadge,
  TODAY_GROUP_ID,
} from '@vsagent/session-view';
export type {
  BuildTreeOptions,
  SessionScope,
  StandaloneGroupId,
  TreeNode,
} from '@vsagent/session-view';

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

/**
 * How often the TreeView re-rendered itself so its elapsed times kept
 * advancing. Nothing runs on it now: the sessions view is a webview that reads
 * its own clock, and the TreeView this belonged to is no longer registered.
 * Kept alive by tree.ts alone, until the stage that deletes it.
 */
export const TREE_REFRESH_INTERVAL_MS = 30_000;

/**
 * Periodic tick used to re-render the tree without asking the daemon anything.
 * Lives here rather than in tree.ts so it can be tested without the vscode
 * module; the caller supplies what a tick should do and disposes the ticker
 * with the extension. Only tree.ts calls it, so nothing ticks today.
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

/**
 * The slice of a vscode view the visibility catch-up needs. The event payload
 * is generic because the two view kinds disagree about it: a TreeView's event
 * carries the new visibility, a WebviewView's carries nothing and the view
 * itself holds the answer.
 */
export interface VisibilitySource<E> {
  readonly visible?: boolean;
  onDidChangeVisibility(listener: (e: E) => void): { dispose: () => void };
}

/**
 * One catch-up render when a view becomes visible again. The ticker skips
 * hidden views, so a view parked for an hour would otherwise show the times it
 * had when it was parked until the next tick came round. Lives here, typed
 * against the shape rather than the vscode module, so it can be tested.
 */
export function createVisibilityCatchUp<E>(
  view: VisibilitySource<E>,
  onVisible: () => void,
): { dispose: () => void } {
  return view.onDidChangeVisibility((e) => {
    const visible = (e as { visible?: boolean } | undefined)?.visible ?? view.visible;
    if (visible === true) onVisible();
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
    segments.push({ text: flattenText(activity, ACTIVITY_MAX_CHARS), priority: ACTIVITY_PRIORITY });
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
    const label = session.gitBranch ?? pathBasename(session.worktreePath ?? '');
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
    activity.text = flattenText(activity.text, target);
    const trimmed = joinSegments(segments);
    if (trimmed.length <= DESCRIPTION_MAX_CHARS) return trimmed;
    return truncateText(trimmed, DESCRIPTION_MAX_CHARS);
  }
  return truncateText(line, DESCRIPTION_MAX_CHARS);
}

// ---------------------------------------------------------------------------
// Task rows (D6): the description line for the delegated work under a session.
// ---------------------------------------------------------------------------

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
    segments.push({
      text: flattenText(detail, TASK_DETAIL_MAX_CHARS),
      priority: TASK_DETAIL_PRIORITY,
    });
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
    detail.text = flattenText(detail.text, target);
    const trimmed = joinSegments(segments);
    if (trimmed.length <= TASK_DESCRIPTION_MAX_CHARS) return trimmed;
    return truncateText(trimmed, TASK_DESCRIPTION_MAX_CHARS);
  }
  return truncateText(line, TASK_DESCRIPTION_MAX_CHARS);
}
