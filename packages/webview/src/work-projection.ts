// Shared, UI-free work facts. The dock and composer deliberately derive from
// this one projection so a task visible in both places is never counted twice.

import type { DetachedJob, TaskNode, TaskRef } from '@vsagent/protocol';

export type ProjectionAvailability = 'loading' | 'ready' | 'stale' | 'unsupported' | 'error';

export interface WorkProjectionSnapshot {
  tasks: readonly TaskNode[];
  taskRevision?: string;
  discoveryComplete: boolean;
  jobs: readonly DetachedJob[];
  jobRevision?: string;
  taskTree: ProjectionAvailability;
  detachedJobs: ProjectionAvailability;
}

export type WorkProjectionEvent =
  | { type: 'taskUpdated'; node: TaskNode; revision: string }
  | { type: 'taskRemoved'; ref: TaskRef; revision: string }
  | { type: 'jobUpdated'; job: DetachedJob; revision: string }
  | { type: 'jobRemoved'; jobId: string; revision: string };

export interface WorkProjectionState extends WorkProjectionSnapshot {
  /** Facts are retained while reconnecting, but no control is safe to enable. */
  stale: boolean;
  /** A revision or transport gap means this state needs a fresh host snapshot. */
  refreshRequired: boolean;
  /** Timestamp when daemon facts last replaced this projection; relative UI freezes here while stale. */
  lastVerifiedAt?: number;
  /** Per-resource verification times prevent a failed companion refresh looking fresh. */
  taskVerifiedAt?: number;
  jobVerifiedAt?: number;
}

const taskKey = (ref: TaskRef): string => `${ref.rootSessionId}\u0000${ref.taskKey}`;

function numberRevision(value: string | undefined): bigint | undefined {
  if (value === undefined || !/^\d+$/.test(value)) return undefined;
  try { return BigInt(value); } catch { return undefined; }
}

/** Opaque revisions are only ordered when the daemon's numeric contract is present. */
function newer(incoming: string, current: string | undefined): boolean {
  if (current === undefined) return true;
  const a = numberRevision(incoming); const b = numberRevision(current);
  return a === undefined || b === undefined ? incoming !== current : a > b;
}

/**
 * Reconciles host snapshots with live events. A snapshot can be in flight
 * while events arrive; those are buffered and replayed only if contiguous.
 */
export class WorkProjection {
  private tasks = new Map<string, TaskNode>();
  private jobs = new Map<string, DetachedJob>();
  private taskRevision: string | undefined;
  private jobRevision: string | undefined;
  /** The last complete resource snapshots fence delayed events, independently of event batches. */
  private taskSnapshotFloor: string | undefined;
  private jobSnapshotFloor: string | undefined;
  /** Revisions are per entity because the daemon batches distinct entity updates. */
  private taskEntityRevisions = new Map<string, string>();
  private jobEntityRevisions = new Map<string, string>();
  /** A deletion survives delayed updates until an authoritative snapshot supersedes it. */
  private taskTombstones = new Map<string, string>();
  private jobTombstones = new Map<string, string>();
  private taskTree: ProjectionAvailability = 'loading';
  private detachedJobs: ProjectionAvailability = 'loading';
  private discoveryComplete = false;
  private stale = false;
  private refreshRequired = false;
  private refreshing = true;
  private lastVerifiedAt: number | undefined;
  private taskVerifiedAt: number | undefined;
  private jobVerifiedAt: number | undefined;
  private readonly pending: WorkProjectionEvent[] = [];

  beginRefresh(): void { this.refreshing = true; }

  disconnect(): void {
    // Reconnection can point at a restarted daemon whose revision counter has
    // started again. Pre-disconnect events are never valid for that epoch.
    this.pending.splice(0);
    this.stale = true;
    this.refreshing = true;
  }

  /** A sequence gap is transport-wide, so facts stay visible but are fenced. */
  sequenceGap(): void { this.stale = true; this.refreshRequired = true; this.refreshing = true; }

  replace(snapshot: WorkProjectionSnapshot): void {
    const tasksReady = snapshot.taskTree === 'ready';
    const jobsReady = snapshot.detachedJobs === 'ready';
    const now = Date.now();
    if (tasksReady) {
      this.tasks = new Map(snapshot.tasks.map((node) => [taskKey(node.ref), node]));
      this.taskRevision = snapshot.taskRevision;
      this.taskSnapshotFloor = snapshot.taskRevision;
      this.taskEntityRevisions = new Map([...this.tasks.keys()].map((key) => [key, snapshot.taskRevision ?? '']));
      this.taskTombstones.clear();
      this.discoveryComplete = snapshot.discoveryComplete;
      this.taskVerifiedAt = now;
    }
    if (jobsReady) {
      this.jobs = new Map(snapshot.jobs.map((job) => [job.jobId, job]));
      this.jobRevision = snapshot.jobRevision;
      this.jobSnapshotFloor = snapshot.jobRevision;
      this.jobEntityRevisions = new Map([...this.jobs.keys()].map((key) => [key, snapshot.jobRevision ?? '']));
      this.jobTombstones.clear();
      this.jobVerifiedAt = now;
    }
    this.taskTree = snapshot.taskTree;
    this.detachedJobs = snapshot.detachedJobs;
    if (tasksReady || jobsReady) this.lastVerifiedAt = now;
    // A partial refresh leaves the reconnect/sequence fence in place. Its
    // failing resource keeps its old facts and explicit availability instead
    // of being silently turned into an empty, current result.
    const complete = tasksReady && jobsReady;
    if (complete) { this.stale = false; this.refreshRequired = false; }
    this.refreshing = false;
    const pending = this.pending.splice(0);
    for (const event of pending) this.apply(event);
  }

  apply(event: WorkProjectionEvent): void {
    if (this.refreshing) { this.pending.push(event); return; }
    if (event.type === 'taskUpdated' || event.type === 'taskRemoved') this.applyTask(event);
    else this.applyJob(event);
  }

  private applyTask(event: Extract<WorkProjectionEvent, { type: 'taskUpdated' | 'taskRemoved' }>): void {
    const key = event.type === 'taskUpdated' ? taskKey(event.node.ref) : taskKey(event.ref);
    if (!newer(event.revision, this.taskSnapshotFloor) || !newer(event.revision, this.taskEntityRevisions.get(key)) || !newer(event.revision, this.taskTombstones.get(key))) return;
    if (event.type === 'taskUpdated') this.tasks.set(key, event.node);
    else { this.tasks.delete(key); this.taskTombstones.set(key, event.revision); }
    this.taskEntityRevisions.set(key, event.revision);
    if (newer(event.revision, this.taskRevision)) this.taskRevision = event.revision;
  }

  private applyJob(event: Extract<WorkProjectionEvent, { type: 'jobUpdated' | 'jobRemoved' }>): void {
    const key = event.type === 'jobUpdated' ? event.job.jobId : event.jobId;
    if (!newer(event.revision, this.jobSnapshotFloor) || !newer(event.revision, this.jobEntityRevisions.get(key)) || !newer(event.revision, this.jobTombstones.get(key))) return;
    if (event.type === 'jobUpdated') this.jobs.set(key, event.job);
    else { this.jobs.delete(key); this.jobTombstones.set(key, event.revision); }
    this.jobEntityRevisions.set(key, event.revision);
    if (newer(event.revision, this.jobRevision)) this.jobRevision = event.revision;
  }

  state(): WorkProjectionState {
    return {
      tasks: [...this.tasks.values()], ...(this.taskRevision === undefined ? {} : { taskRevision: this.taskRevision }), discoveryComplete: this.discoveryComplete,
      jobs: [...this.jobs.values()], ...(this.jobRevision === undefined ? {} : { jobRevision: this.jobRevision }), taskTree: this.taskTree,
      detachedJobs: this.detachedJobs, stale: this.stale, refreshRequired: this.refreshRequired,
      ...(this.lastVerifiedAt === undefined ? {} : { lastVerifiedAt: this.lastVerifiedAt }),
      ...(this.taskVerifiedAt === undefined ? {} : { taskVerifiedAt: this.taskVerifiedAt }),
      ...(this.jobVerifiedAt === undefined ? {} : { jobVerifiedAt: this.jobVerifiedAt }),
    };
  }
}

export interface WorkSummary {
  taskCount: number;
  activeTaskCount: number;
  backgroundAgentCount: number;
  partialTasks: boolean;
  jobCount: number;
  activeJobCount: number;
  attentionJobCount: number;
  stale: boolean;
  taskControlsAvailable: boolean;
  jobControlsAvailable: boolean;
}

const agentTask = (node: TaskNode): boolean => node.summary.kind === 'subagent';
const activeTask = (node: TaskNode): boolean => agentTask(node) && node.summary.state === 'running';
const activeJob = (job: DetachedJob): boolean => ['starting', 'running', 'stopping'].includes(job.state);

/** Counts canonical TaskRef executions once and never folds process jobs into agents. */
export function selectWorkSummary(state: WorkProjectionState): WorkSummary {
  const taskIds = new Set<string>();
  let activeTaskCount = 0; let backgroundAgentCount = 0;
  for (const node of state.tasks) {
    if (!agentTask(node)) continue;
    const id = taskKey(node.ref);
    if (taskIds.has(id)) continue;
    taskIds.add(id);
    if (activeTask(node)) activeTaskCount += 1;
    if (activeTask(node) && node.lifetime === 'background') backgroundAgentCount += 1;
  }
  const jobs = state.jobs;
  return {
    taskCount: taskIds.size, activeTaskCount, backgroundAgentCount,
    partialTasks: state.taskTree !== 'ready' || !state.discoveryComplete || state.tasks.some((node) => node.parentage === 'unresolved'),
    jobCount: jobs.length, activeJobCount: jobs.filter(activeJob).length,
    attentionJobCount: jobs.filter((job) => job.state === 'failed' || job.state === 'lost' || job.state === 'unknown').length,
    stale: state.stale,
    taskControlsAvailable: !state.stale && state.taskTree === 'ready',
    jobControlsAvailable: !state.stale && state.detachedJobs === 'ready',
  };
}

/** The composer uses the exact same counts as the dock; it has no second aggregate. */
export const selectComposerWorkSummary = selectWorkSummary;
