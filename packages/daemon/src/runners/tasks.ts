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

import type { TaskKind, TaskState, TaskSummary } from '@sessionplane/protocol';

/**
 * How many tasks a runner remembers. Settled tasks are kept so a client can
 * still show what a turn delegated after it finished, but not without bound:
 * past this many, the oldest settled ones are dropped. Running tasks are
 * never dropped — a session with more than this many live subagents would
 * rather show a long list than a wrong one.
 */
export const MAX_TRACKED_TASKS = 32;

/**
 * How many filtered or early-settled task ids the tracker remembers. Both sets
 * hold ids only, and both exist to make a later event about the same task
 * behave like the earlier one it belongs with. Oldest ids are forgotten first
 * once the cap is reached.
 */
export const MAX_REMEMBERED_TASK_IDS = 64;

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
  /** True when the SDK registered this task in the background. */
  is_backgrounded?: boolean;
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
  /** Same meaning as on task_started; not every build stamps every event. */
  skip_transcript?: boolean;
}

export interface TaskUpdatedEvent {
  subtype: 'task_updated';
  task_id: string;
  patch?: {
    status?: 'pending' | 'running' | 'completed' | 'failed' | 'killed' | 'paused';
    description?: string;
    is_backgrounded?: boolean;
  };
  /** Same meaning as on task_started; not every build stamps every event. */
  skip_transcript?: boolean;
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

/**
 * Whether a system message from the substrate is one this tracker consumes.
 *
 * The task_id is part of the test, not an assumption made after it: the id is
 * the only handle anything downstream has on a task — it names the sidecar
 * transcript, it is what `sessions.stopTask` takes, and a client builds tree
 * ids out of it. An event without a usable one describes work nobody can
 * address, so it is not a task event as far as this daemon is concerned.
 */
export function isTaskEvent(message: { subtype?: string; task_id?: unknown }): message is TaskEvent & {
  subtype: string;
} {
  const known =
    message.subtype === 'task_started' ||
    message.subtype === 'task_progress' ||
    message.subtype === 'task_updated' ||
    message.subtype === 'task_notification';
  return known && hasTaskId(message);
}

/** A task id usable as a handle: a non-empty string. */
function hasTaskId(event: { task_id?: unknown }): boolean {
  return typeof event.task_id === 'string' && event.task_id.length > 0;
}

/** The housekeeping flag, wherever on a task event the substrate stamped it. */
function skipTranscriptOf(event: TaskEvent): boolean | undefined {
  return (event as { skip_transcript?: boolean }).skip_transcript;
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

  /**
   * Ids of housekeeping tasks the tracker has decided not to show. The
   * substrate stamps skip_transcript on the event that carries it and not
   * necessarily on the rest, so the decision is remembered against the id:
   * without that, a bare task_progress for a compaction would create the very
   * row the flag exists to suppress.
   */
  private readonly skipped = new Set<string>();

  /**
   * Terminal states that arrived before the task they describe. The substrate
   * can deliver a notification ahead of the start it belongs to, and that
   * notification is a task's only completion event — dropping it leaves a row
   * spinning for the rest of the session.
   */
  private readonly settledEarly = new Map<string, TaskState>();

  /** Background registration facts, which are not part of the public task row. */
  private readonly backgrounded = new Map<string, boolean>();
  /** Bounded registration updates received before their task_started bookend. */
  private readonly pendingBackgrounded = new Map<string, boolean>();
  /** Rows stopped from an explicitly foreground result, not an SDK terminal event. */
  private readonly settledAtTurnEnd = new Set<string>();

  constructor(private readonly now: () => number = Date.now) {}

  /**
   * Fold one substrate event in. Returns true when the tracked list changed,
   * so the caller only re-publishes on a real change.
   */
  apply(event: TaskEvent): boolean {
    // Defence in depth behind isTaskEvent: an unaddressable task is worse than
    // no task, because a client keys rows on the id and two of them collide.
    if (!hasTaskId(event)) return false;
    // A flagged event about a task already on the list settles it as usual:
    // the flag suppresses rows, and suppressing a row that exists by dropping
    // its completion event would only strand it.
    if (skipTranscriptOf(event) === true && !this.tasks.has(event.task_id)) {
      this.remember(this.skipped, event.task_id);
    }
    if (this.skipped.has(event.task_id)) return false;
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
    const existing = this.tasks.get(event.task_id);
    // A start for a task that is still running adds nothing the tracker does
    // not have. A start for a settled one is a reused id — the substrate hands
    // the same id back for new work — so the row starts over rather than
    // staying finished while the task it now names is live.
    if (existing !== undefined && existing.state === 'running') {
      // A progress event can create the row before its task_started bookend.
      const pending = this.pendingBackgrounded.get(event.task_id);
      this.pendingBackgrounded.delete(event.task_id);
      if (event.is_backgrounded !== undefined) this.backgrounded.set(event.task_id, event.is_backgrounded);
      else if (pending !== undefined) this.backgrounded.set(event.task_id, pending);
      return false;
    }
    const task: TaskSummary = {
      taskId: event.task_id,
      kind: kindOf(event),
      label: event.description ?? event.subagent_type ?? 'task',
      state: 'running',
      startedAt: new Date(this.now()).toISOString(),
    };
    if (event.tool_use_id !== undefined) task.toolUseId = event.tool_use_id;
    if (event.subagent_type !== undefined) task.agentType = event.subagent_type;
    // Its own completion may already have come and gone.
    const early = this.takeSettledEarly(event.task_id);
    if (early !== undefined) task.state = early;
    const pending = this.pendingBackgrounded.get(event.task_id);
    this.pendingBackgrounded.delete(event.task_id);
    if (event.is_backgrounded !== undefined) this.backgrounded.set(event.task_id, event.is_backgrounded);
    else if (existing === undefined && pending !== undefined) this.backgrounded.set(event.task_id, pending);
    else this.backgrounded.delete(event.task_id);
    this.settledAtTurnEnd.delete(event.task_id);
    this.tasks.set(event.task_id, task);
    this.evict();
    return true;
  }

  private onProgress(event: TaskProgressEvent): boolean {
    const task = this.ensure(event.task_id, () => ({
      taskId: event.task_id,
      kind: kindOf(event),
      label: event.description ?? 'task',
      // A completion that arrived before this progress event is the last word
      // on the task, even though progress is what created the row.
      state: this.takeSettledEarly(event.task_id) ?? ('running' as TaskState),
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
    const state = stateFromPatchStatus(event.patch?.status);
    const task = this.tasks.get(event.task_id);
    if (task === undefined) {
      if (event.patch?.is_backgrounded !== undefined) this.rememberBackgrounded(event.task_id, event.patch.is_backgrounded);
      // Hold a terminal state for a task whose start has not arrived yet, so
      // the row is born finished instead of born spinning with its only
      // completion already spent.
      if (state !== undefined && state !== 'running') {
        this.rememberSettledEarly(event.task_id, state);
      }
      return false;
    }
    let changed = false;
    // A terminal SDK verdict supersedes a provisional foreground settlement,
    // even when both use the same protocol state (stopped).
    if (state !== undefined && state !== 'running') this.settledAtTurnEnd.delete(event.task_id);
    if (event.patch?.is_backgrounded !== undefined) {
      this.backgrounded.set(event.task_id, event.patch.is_backgrounded);
      // Edge and task-level events are explicitly unordered in the SDK.
      if (event.patch.is_backgrounded && this.settledAtTurnEnd.delete(event.task_id)) {
        task.state = 'running';
        changed = true;
      }
    }
    if (state !== undefined && this.allowState(task, state)) {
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
    const state = stateFromNotificationStatus(event.status);
    const task = this.tasks.get(event.task_id);
    if (task === undefined) {
      // The notification is a task's only completion event. Dropping one that
      // overtook its own task_started would leave that task running forever.
      if (state !== undefined) this.rememberSettledEarly(event.task_id, state);
      return false;
    }
    let changed = false;
    // A terminal notification is authoritative even when it repeats the
    // provisional stopped state recorded at the parent turn boundary.
    if (state !== undefined && state !== 'running') this.settledAtTurnEnd.delete(event.task_id);
    if (state !== undefined && this.allowState(task, state)) {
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

  /**
   * Whether a task may move to `state`. A settled task never goes back to
   * running on a stray late update — the substrate reports a paused or
   * re-queued status for work it has already finished, and honouring that
   * would put a spinner next to a task nothing will ever complete again.
   */
  private allowState(task: TaskSummary, state: TaskState): boolean {
    if (task.state === state) return false;
    if (state !== 'running') return true;
    if (task.state === 'running') return false;
    return false;
  }

  private rememberSettledEarly(taskId: string, state: TaskState): void {
    this.settledEarly.set(taskId, state);
    if (this.settledEarly.size <= MAX_REMEMBERED_TASK_IDS) return;
    const oldest = this.settledEarly.keys().next();
    if (!oldest.done) this.settledEarly.delete(oldest.value);
  }

  private rememberBackgrounded(taskId: string, isBackgrounded: boolean): void {
    this.pendingBackgrounded.delete(taskId);
    this.pendingBackgrounded.set(taskId, isBackgrounded);
    if (this.pendingBackgrounded.size <= MAX_REMEMBERED_TASK_IDS) return;
    const oldest = this.pendingBackgrounded.keys().next();
    if (!oldest.done) this.pendingBackgrounded.delete(oldest.value);
  }

  private takeSettledEarly(taskId: string): TaskState | undefined {
    const state = this.settledEarly.get(taskId);
    if (state !== undefined) this.settledEarly.delete(taskId);
    return state;
  }

  /** Insertion-ordered id memory with a cap; oldest id goes first. */
  private remember(ids: Set<string>, taskId: string): void {
    ids.add(taskId);
    if (ids.size <= MAX_REMEMBERED_TASK_IDS) return;
    const oldest = ids.values().next();
    if (!oldest.done) ids.delete(oldest.value);
  }

  /**
   * A result proves an explicitly foreground task's blocking tool call ended,
   * but says nothing about backgrounded or unclassified tasks. Settle only the
   * former; every other row remains live until a terminal task event or the
   * runner's CLI process shuts down.
   */
  settleForegroundRunning(): boolean {
    let changed = false;
    for (const [taskId, task] of this.tasks) {
      if (task.state !== 'running' || this.backgrounded.get(taskId) !== false) continue;
      task.state = 'stopped';
      this.settledAtTurnEnd.add(taskId);
      changed = true;
    }
    if (changed) this.evict();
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
      if (task.state !== 'running') {
        this.tasks.delete(taskId);
        this.backgrounded.delete(taskId);
        this.settledAtTurnEnd.delete(taskId);
      }
    }
  }

  /** True when a live task exists under this id and has not settled. */
  isRunning(taskId: string): boolean {
    return this.tasks.get(taskId)?.state === 'running';
  }

  /** True when any tracked task is still running, regardless of id. */
  hasRunningTasks(): boolean {
    for (const task of this.tasks.values()) {
      if (task.state === 'running') return true;
    }
    return false;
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
    this.skipped.clear();
    this.settledEarly.clear();
    this.backgrounded.clear();
    this.pendingBackgrounded.clear();
    this.settledAtTurnEnd.clear();
  }
}
