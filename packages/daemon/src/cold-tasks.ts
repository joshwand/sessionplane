// Task rows for sessions no runner is reporting on. A subagent sidecar on
// disk is the durable record of delegated work, so a session that detached —
// or one SessionPlane only observes — still has rows to show; they name the same
// agentId a live row would, which is what keeps them openable through
// sessions.subagentTranscript.

import { stat } from 'node:fs/promises';

import { listSidecars, subagentsDirFor, type SidecarRef } from '@sessionplane/transcript';
import type { TaskSummary } from '@sessionplane/protocol';

/** How a directory looked when the tasks were last derived from it. */
interface DirStamp {
  /** False when the directory does not exist, which is its own valid state. */
  exists: boolean;
  mtimeMs: number;
}

interface CacheEntry {
  stamp: DirStamp;
  /** The refs the rows were derived from, kept so freshness can be re-read
   *  without another directory listing. */
  refs: SidecarRef[];
  tasks: TaskSummary[];
  /** When the sidecar mtimes behind these rows were last read. */
  checkedAt: number;
}

const ABSENT: DirStamp = { exists: false, mtimeMs: 0 };

/**
 * How recently a sidecar must have been written for its subagent to count as
 * still working. A sidecar grows on every tool call and every assistant
 * message, so a run that is alive touches its file far more often than this;
 * a run that has ended never touches it again. The window has to outlast the
 * longest quiet stretch inside a live run — a single slow tool call — without
 * being so wide that a just-finished run keeps claiming to be running.
 */
export const SIDECAR_RUNNING_WINDOW_MS = 45_000;

/**
 * How often the sidecar mtimes behind a session's cached rows are read again.
 * A sidecar growing does not move its directory's mtime, so the directory
 * stamp cannot see a run start or end; only re-reading the files can, and the
 * cost of doing so is bounded by this interval and by the fact that a session
 * that never delegated has no files to read.
 */
export const SIDECAR_FRESHNESS_RECHECK_MS = 5_000;

function sameStamp(a: DirStamp, b: DirStamp): boolean {
  return a.exists === b.exists && a.mtimeMs === b.mtimeMs;
}

/**
 * One sidecar as a task row: identity and metadata only, no live metrics.
 *
 * The state is read off the file rather than off a runner. A sidecar written
 * moments ago belongs to a subagent that is still working, and saying
 * 'closed' about it is what left an observed session's running subagents
 * looking finished — and left the panel's Follow output, which is gated on a
 * running task, out of reach. Cancel is not: no runner holds this task, so
 * there is nothing to cancel, and the row stays read-only either way.
 */
function taskFor(ref: SidecarRef, running: boolean): TaskSummary {
  const task: TaskSummary = {
    taskId: ref.agentId,
    kind: 'subagent',
    label: ref.description ?? `subagent ${ref.agentId.slice(0, 8)}`,
    state: running ? 'running' : 'closed',
    origin: 'transcript',
  };
  if (ref.toolUseId !== undefined) task.toolUseId = ref.toolUseId;
  if (ref.agentType !== undefined) task.agentType = ref.agentType;
  if (ref.model !== undefined) task.model = ref.model;
  return task;
}

export interface ColdTaskCacheOptions {
  /** Directory listing, injectable so tests can count how often it runs. */
  list?: typeof listSidecars;
  /** Clock, injectable so a test can move past the recheck interval. */
  now?: () => number;
}

/**
 * Disk-derived task rows, cached per session behind a stat of the session's
 * `subagents/` directory.
 *
 * Tasks ride on every decorated session record and sessions.list touches every
 * session in a project, so the derivation has to cost about nothing when
 * nothing moved: one stat per session per pass, a readdir only when the stat
 * differs from the one the cached rows were built on, and a stat per sidecar
 * at most once every SIDECAR_FRESHNESS_RECHECK_MS for the sessions that have
 * sidecars at all. Nothing here
 * watches anything — the cache revalidates on the paths that already decorate
 * sessions, which is what keeps unsubscribed sessions free of watchers.
 */
export class ColdTaskCache {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly list: typeof listSidecars;
  private readonly now: () => number;

  constructor(options: ColdTaskCacheOptions = {}) {
    this.list = options.list ?? listSidecars;
    this.now = options.now ?? Date.now;
  }

  /**
   * Rows derived on the last revalidation, or undefined when this session has
   * never been revalidated or has no sidecars. Synchronous, because the
   * session decorator it serves is.
   */
  peek(sessionId: string): TaskSummary[] | undefined {
    const entry = this.entries.get(sessionId);
    if (entry === undefined || entry.tasks.length === 0) return undefined;
    return entry.tasks.map((task) => ({ ...task }));
  }

  /**
   * Bring one session's rows up to date. Returns true when the derived list
   * changed, so a caller that publishes records can skip a no-op broadcast.
   */
  async revalidate(sessionId: string, transcriptPath: string): Promise<boolean> {
    const stamp = await this.stamp(transcriptPath);
    const entry = this.entries.get(sessionId);
    const at = this.now();
    const dirMoved = entry === undefined || !sameStamp(entry.stamp, stamp);
    // A sidecar growing leaves the directory's mtime alone, so the stamp
    // alone can never see a subagent start or stop working. Re-reading the
    // files it already knows about is what does, on an interval; a session
    // with no sidecars has none to read and still costs one stat.
    if (!dirMoved && at - entry.checkedAt < SIDECAR_FRESHNESS_RECHECK_MS) return false;
    const refs = dirMoved ? (stamp.exists ? await this.list(transcriptPath) : []) : entry.refs;
    const tasks = await Promise.all(
      refs.map(async (ref) => taskFor(ref, await this.isFresh(ref, at))),
    );
    const before = entry?.tasks;
    this.entries.set(sessionId, { stamp, refs, tasks, checkedAt: at });
    return !sameTasks(before, tasks);
  }

  /**
   * Sessions whose rows currently claim a subagent is still at work.
   *
   * A row promoted from a sidecar's mtime settles back to 'closed' on nothing
   * but the passage of time: no event fires when a subagent stops writing, so
   * whoever published the promotion has to come back and look, or every
   * client keeps a finished run pulsing forever. This is who it has to come
   * back for.
   */
  runningSessionIds(): string[] {
    const ids: string[] = [];
    for (const sessionId of this.entries.keys()) {
      if (this.hasRunningTasks(sessionId)) ids.push(sessionId);
    }
    return ids;
  }

  /**
   * Whether this one session's rows claim a subagent is still at work.
   *
   * Same evidence `runningSessionIds` gathers, asked about a single session,
   * because it answers a second question too: a sidecar being written right
   * now is the only witness a session nobody is driving has that it is still
   * working, so it is what keeps the session itself from being drawn as
   * settled while its delegated work runs. Synchronous, like `peek`, so the
   * decorator can consult it inline.
   */
  hasRunningTasks(sessionId: string): boolean {
    const entry = this.entries.get(sessionId);
    if (entry === undefined) return false;
    return entry.tasks.some((task) => task.state === 'running');
  }

  /** Drop a session's entry, for a session that left the store. */
  forget(sessionId: string): void {
    this.entries.delete(sessionId);
  }

  /** Whether this sidecar was written recently enough to still be running. */
  private async isFresh(ref: SidecarRef, at: number): Promise<boolean> {
    try {
      const info = await stat(ref.jsonlPath);
      return at - info.mtimeMs < SIDECAR_RUNNING_WINDOW_MS;
    } catch {
      // A sidecar that vanished between the listing and the stat is not work
      // in progress.
      return false;
    }
  }

  private async stamp(transcriptPath: string): Promise<DirStamp> {
    try {
      const info = await stat(subagentsDirFor(transcriptPath));
      return { exists: true, mtimeMs: info.mtimeMs };
    } catch {
      return ABSENT;
    }
  }
}

/**
 * Row-for-row identity, plus state: a subagent starting or finishing changes
 * nothing about the list except which rows say 'running', and that is exactly
 * the change a client is waiting to be told about.
 */
function sameTasks(before: TaskSummary[] | undefined, after: TaskSummary[]): boolean {
  if (before === undefined) return after.length === 0;
  if (before.length !== after.length) return false;
  return before.every(
    (task, index) => task.taskId === after[index]?.taskId && task.state === after[index]?.state,
  );
}
