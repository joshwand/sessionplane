// TaskTracker: the runner's live picture of the delegated work a session has
// going — subagents, and tool runs the substrate tracks as tasks.
//
// The substrate reports these as four kinds of edge event (task_started,
// task_progress, task_updated, task_notification), each carrying a task_id.
// That id is the same string the subagent's sidecar transcript is named after
// (<project>/<sessionId>/subagents/agent-<taskId>.jsonl), so one id addresses
// both the running task and its transcript.
//
// Kept out of the SDK runner so it can be tested against recorded event
// shapes without spawning a CLI.

import type { TaskKind, TaskState, TaskSummary } from '@vsagent/protocol';

/**
 * How many tasks a runner remembers. Settled tasks are kept so a client can
 * still show what a turn delegated after it finished, but not without bound:
 * past this many, the oldest settled ones are dropped. Running tasks are
 * never dropped — a session with more than this many live subagents would
 * rather show a long list than a wrong one.
 */
export const MAX_TRACKED_TASKS = 32;

/** task_type values the substrate uses for Task-tool subagents. */
const SUBAGENT_TASK_TYPE = 'local_agent';

interface TaskUsage {
  total_tokens?: number;
  tool_uses?: number;
  duration_ms?: number;
}

export interface TaskStartedEvent {
  subtype: 'task_started';
  task_id: string;
  tool_use_id?: string;
  description?: string;
  subagent_type?: string;
  task_type?: string;
  /**
   * Ambient housekeeping the CLI runs for itself (prompt suggestions,
   * compaction). Not work anyone delegated, so it is not tracked at all.
   */
  skip_transcript?: boolean;
}

export interface TaskProgressEvent {
  subtype: 'task_progress';
  task_id: string;
  tool_use_id?: string;
  description?: string;
  subagent_type?: string;
  usage?: TaskUsage;
  last_tool_name?: string;
}

export interface TaskUpdatedEvent {
  subtype: 'task_updated';
  task_id: string;
  patch?: {
    status?: 'pending' | 'running' | 'completed' | 'failed' | 'killed' | 'paused';
    description?: string;
  };
}

export interface TaskNotificationEvent {
  subtype: 'task_notification';
  task_id: string;
  tool_use_id?: string;
  status?: 'completed' | 'failed' | 'stopped';
  summary?: string;
  usage?: TaskUsage;
  skip_transcript?: boolean;
}

export type TaskEvent =
  | TaskStartedEvent
  | TaskProgressEvent
  | TaskUpdatedEvent
  | TaskNotificationEvent;

/** Whether a system message from the substrate is one this tracker consumes. */
export function isTaskEvent(message: { subtype?: string }): message is TaskEvent & {
  subtype: string;
} {
  return (
    message.subtype === 'task_started' ||
    message.subtype === 'task_progress' ||
    message.subtype === 'task_updated' ||
    message.subtype === 'task_notification'
  );
}

/**
 * The substrate's status vocabulary, mapped onto the protocol's. A killed
 * task is reported as 'stopped' rather than 'error' because someone asked for
 * it; 'paused' stays 'running' because the task is still the session's to
 * finish.
 */
function stateFromPatchStatus(status: string | undefined): TaskState | undefined {
  switch (status) {
    case 'completed':
      return 'ok';
    case 'failed':
      return 'error';
    case 'killed':
      return 'stopped';
    case 'pending':
    case 'running':
    case 'paused':
      return 'running';
    default:
      return undefined;
  }
}

function stateFromNotificationStatus(status: string | undefined): TaskState | undefined {
  switch (status) {
    case 'completed':
      return 'ok';
    case 'failed':
      return 'error';
    case 'stopped':
      return 'stopped';
    default:
      return undefined;
  }
}

function kindOf(event: TaskStartedEvent | TaskProgressEvent): TaskKind {
  const taskType = 'task_type' in event ? event.task_type : undefined;
  if (event.subagent_type !== undefined || taskType === SUBAGENT_TASK_TYPE) return 'subagent';
  return 'tool-run';
}

export class TaskTracker {
  /** Insertion-ordered: first seen first, which is the order a client lists them. */
  private readonly tasks = new Map<string, TaskSummary>();

  constructor(private readonly now: () => number = Date.now) {}

  /**
   * Fold one substrate event in. Returns true when the tracked list changed,
   * so the caller only re-publishes on a real change.
   */
  apply(event: TaskEvent): boolean {
    switch (event.subtype) {
      case 'task_started':
        return this.onStarted(event);
      case 'task_progress':
        return this.onProgress(event);
      case 'task_updated':
        return this.onUpdated(event);
      case 'task_notification':
        return this.onNotification(event);
      default:
        return false;
    }
  }

  private onStarted(event: TaskStartedEvent): boolean {
    if (event.skip_transcript === true) return false;
    const existing = this.tasks.get(event.task_id);
    const task: TaskSummary = existing ?? {
      taskId: event.task_id,
      kind: kindOf(event),
      label: event.description ?? event.subagent_type ?? 'task',
      state: 'running',
      startedAt: new Date(this.now()).toISOString(),
    };
    if (existing === undefined) {
      if (event.tool_use_id !== undefined) task.toolUseId = event.tool_use_id;
      if (event.subagent_type !== undefined) task.agentType = event.subagent_type;
      this.tasks.set(event.task_id, task);
      this.evict();
      return true;
    }
    // A repeated start for a known task adds nothing the tracker does not have.
    return false;
  }

  private onProgress(event: TaskProgressEvent): boolean {
    const task = this.ensure(event.task_id, () => ({
      taskId: event.task_id,
      kind: kindOf(event),
      label: event.description ?? 'task',
      state: 'running' as TaskState,
      startedAt: new Date(this.now()).toISOString(),
    }));
    let changed = task.created;
    const current = task.summary;
    if (event.tool_use_id !== undefined && current.toolUseId !== event.tool_use_id) {
      current.toolUseId = event.tool_use_id;
      changed = true;
    }
    if (event.subagent_type !== undefined && current.agentType !== event.subagent_type) {
      current.agentType = event.subagent_type;
      changed = true;
    }
    // The progress description is the live sub-step, not the task's identity,
    // so it lands in detail and leaves the label the task started with.
    if (event.description !== undefined && current.detail !== event.description) {
      current.detail = event.description;
      changed = true;
    }
    if (event.last_tool_name !== undefined && current.lastToolName !== event.last_tool_name) {
      current.lastToolName = event.last_tool_name;
      changed = true;
    }
    if (this.applyUsage(current, event.usage)) changed = true;
    return changed;
  }

  private onUpdated(event: TaskUpdatedEvent): boolean {
    const task = this.tasks.get(event.task_id);
    if (task === undefined) return false;
    let changed = false;
    const state = stateFromPatchStatus(event.patch?.status);
    if (state !== undefined && task.state !== state) {
      task.state = state;
      changed = true;
    }
    const description = event.patch?.description;
    if (description !== undefined && task.detail !== description) {
      task.detail = description;
      changed = true;
    }
    if (changed) this.evict();
    return changed;
  }

  private onNotification(event: TaskNotificationEvent): boolean {
    if (event.skip_transcript === true && !this.tasks.has(event.task_id)) return false;
    const task = this.tasks.get(event.task_id);
    if (task === undefined) return false;
    let changed = false;
    const state = stateFromNotificationStatus(event.status);
    if (state !== undefined && task.state !== state) {
      task.state = state;
      changed = true;
    }
    if (this.applyUsage(task, event.usage)) changed = true;
    if (changed) this.evict();
    return changed;
  }

  /**
   * Usage counters only ever grow within a task, and the substrate can report
   * a stale one out of order, so a smaller number is ignored rather than
   * allowed to walk a live counter backwards.
   */
  private applyUsage(task: TaskSummary, usage: TaskUsage | undefined): boolean {
    if (usage === undefined) return false;
    let changed = false;
    if (typeof usage.tool_uses === 'number' && usage.tool_uses > (task.stepCount ?? -1)) {
      task.stepCount = usage.tool_uses;
      changed = true;
    }
    if (typeof usage.duration_ms === 'number' && usage.duration_ms > (task.elapsedMs ?? -1)) {
      task.elapsedMs = usage.duration_ms;
      changed = true;
    }
    if (typeof usage.total_tokens === 'number' && usage.total_tokens > (task.tokens ?? -1)) {
      task.tokens = usage.total_tokens;
      changed = true;
    }
    return changed;
  }

  private ensure(
    taskId: string,
    make: () => TaskSummary,
  ): { summary: TaskSummary; created: boolean } {
    const existing = this.tasks.get(taskId);
    if (existing !== undefined) return { summary: existing, created: false };
    const summary = make();
    this.tasks.set(taskId, summary);
    this.evict();
    return { summary, created: true };
  }

  /** Drop the oldest settled tasks once the list outgrows its cap. */
  private evict(): void {
    if (this.tasks.size <= MAX_TRACKED_TASKS) return;
    for (const [taskId, task] of this.tasks) {
      if (this.tasks.size <= MAX_TRACKED_TASKS) return;
      if (task.state !== 'running') this.tasks.delete(taskId);
    }
  }

  /** True when a live task exists under this id and has not settled. */
  isRunning(taskId: string): boolean {
    return this.tasks.get(taskId)?.state === 'running';
  }

  has(taskId: string): boolean {
    return this.tasks.has(taskId);
  }

  /** Snapshot for publishing. Copies, so a consumer holding one cannot see it mutate. */
  list(): TaskSummary[] {
    return [...this.tasks.values()].map((task) => ({ ...task }));
  }

  /**
   * Forget everything. The substrate's task ids belong to one CLI process, so
   * a restart invalidates the whole list rather than any part of it.
   */
  reset(): void {
    this.tasks.clear();
  }
}
