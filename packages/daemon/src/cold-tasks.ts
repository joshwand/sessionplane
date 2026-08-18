// Task rows for sessions no runner is reporting on. A subagent sidecar on
// disk is the durable record of delegated work, so a session that detached —
// or one vsagent only observes — still has rows to show; they name the same
// agentId a live row would, which is what keeps them openable through
// sessions.subagentTranscript.

import { stat } from 'node:fs/promises';

import { listSidecars, subagentsDirFor } from '@vsagent/transcript';
import type { TaskSummary } from '@vsagent/protocol';

/** How a directory looked when the tasks were last derived from it. */
interface DirStamp {
  /** False when the directory does not exist, which is its own valid state. */
  exists: boolean;
  mtimeMs: number;
}

interface CacheEntry {
  stamp: DirStamp;
  tasks: TaskSummary[];
}

const ABSENT: DirStamp = { exists: false, mtimeMs: 0 };

function sameStamp(a: DirStamp, b: DirStamp): boolean {
  return a.exists === b.exists && a.mtimeMs === b.mtimeMs;
}

/** One sidecar as a task row: identity and metadata only, no live metrics. */
function taskFor(ref: {
  agentId: string;
  toolUseId?: string;
  agentType?: string;
  description?: string;
  model?: string;
}): TaskSummary {
  const task: TaskSummary = {
    taskId: ref.agentId,
    kind: 'subagent',
    label: ref.description ?? `subagent ${ref.agentId.slice(0, 8)}`,
    state: 'closed',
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
}

/**
 * Disk-derived task rows, cached per session behind a stat of the session's
 * `subagents/` directory.
 *
 * Tasks ride on every decorated session record and sessions.list touches every
 * session in a project, so the derivation has to cost about nothing when
 * nothing moved: one stat per session per pass, and a readdir only when the
 * stat differs from the one the cached rows were built on. Nothing here
 * watches anything — the cache revalidates on the paths that already decorate
 * sessions, which is what keeps unsubscribed sessions free of watchers.
 */
export class ColdTaskCache {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly list: typeof listSidecars;

  constructor(options: ColdTaskCacheOptions = {}) {
    this.list = options.list ?? listSidecars;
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
    if (entry !== undefined && sameStamp(entry.stamp, stamp)) return false;
    const tasks = stamp.exists ? (await this.list(transcriptPath)).map(taskFor) : [];
    const before = entry?.tasks;
    this.entries.set(sessionId, { stamp, tasks });
    return !sameTasks(before, tasks);
  }

  /** Drop a session's entry, for a session that left the store. */
  forget(sessionId: string): void {
    this.entries.delete(sessionId);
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

/** Row-for-row identity, which is all the publish decision needs. */
function sameTasks(before: TaskSummary[] | undefined, after: TaskSummary[]): boolean {
  if (before === undefined) return after.length === 0;
  if (before.length !== after.length) return false;
  return before.every((task, index) => task.taskId === after[index]?.taskId);
}
