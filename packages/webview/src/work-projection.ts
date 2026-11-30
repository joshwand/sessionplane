// Shared, UI-free work facts. The dock and composer deliberately derive from
// this one projection so a task visible in both places is never counted twice.

import type { DetachedJob, TaskNode, TaskRef, TaskSummary } from '@sessionplane/protocol';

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
  /** The transport is disconnected or has a sequence gap, so no control is safe to enable. */
  stale: boolean;
  /** A revision or transport gap means this state needs a fresh host snapshot. */
  refreshRequired: boolean;
  /** Timestamp when daemon facts last replaced this projection; relative UI freezes here while stale. */
  lastVerifiedAt?: number;
  /** Per-resource verification times prevent a failed companion refresh looking fresh. */
  taskVerifiedAt?: number;
  jobVerifiedAt?: number;
  /** Retained facts whose resource did not return a ready snapshot. */
  taskFactsStale: boolean;
  jobFactsStale: boolean;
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
      this.discoveryComplete = snapshot.discoveryComplete;
      this.taskVerifiedAt = now;
    }
    if (jobsReady) {
      this.jobs = new Map(snapshot.jobs.map((job) => [job.jobId, job]));
      this.jobRevision = snapshot.jobRevision;
      this.jobSnapshotFloor = snapshot.jobRevision;
      this.jobEntityRevisions = new Map([...this.jobs.keys()].map((key) => [key, snapshot.jobRevision ?? '']));
      this.jobVerifiedAt = now;
    }
    this.taskTree = snapshot.taskTree;
    this.detachedJobs = snapshot.detachedJobs;
    if (tasksReady || jobsReady) this.lastVerifiedAt = now;
    // A response proves the transport is current even when one independent
    // resource failed or is unsupported. That resource keeps its old facts
    // and explicit availability rather than becoming an empty result.
    this.stale = false;
    this.refreshRequired = false;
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
    if (this.taskTree !== 'ready') return;
    const key = event.type === 'taskUpdated' ? taskKey(event.node.ref) : taskKey(event.ref);
    if (!newer(event.revision, this.taskSnapshotFloor) || !newer(event.revision, this.taskEntityRevisions.get(key))) return;
    if (event.type === 'taskUpdated') this.tasks.set(key, event.node);
    else this.tasks.delete(key);
    this.taskEntityRevisions.set(key, event.revision);
    if (newer(event.revision, this.taskRevision)) this.taskRevision = event.revision;
  }

  private applyJob(event: Extract<WorkProjectionEvent, { type: 'jobUpdated' | 'jobRemoved' }>): void {
    if (this.detachedJobs !== 'ready') return;
    const key = event.type === 'jobUpdated' ? event.job.jobId : event.jobId;
    if (!newer(event.revision, this.jobSnapshotFloor) || !newer(event.revision, this.jobEntityRevisions.get(key))) return;
    if (event.type === 'jobUpdated') this.jobs.set(key, event.job);
    else this.jobs.delete(key);
    this.jobEntityRevisions.set(key, event.revision);
    if (newer(event.revision, this.jobRevision)) this.jobRevision = event.revision;
  }

  state(): WorkProjectionState {
    return {
      tasks: [...this.tasks.values()], ...(this.taskRevision === undefined ? {} : { taskRevision: this.taskRevision }), discoveryComplete: this.discoveryComplete,
      jobs: [...this.jobs.values()], ...(this.jobRevision === undefined ? {} : { jobRevision: this.jobRevision }), taskTree: this.taskTree,
      detachedJobs: this.detachedJobs, stale: this.stale, refreshRequired: this.refreshRequired,
      taskFactsStale: this.taskTree !== 'ready' && this.tasks.size > 0,
      jobFactsStale: this.detachedJobs !== 'ready' && this.jobs.size > 0,
      ...(this.lastVerifiedAt === undefined ? {} : { lastVerifiedAt: this.lastVerifiedAt }),
      ...(this.taskVerifiedAt === undefined ? {} : { taskVerifiedAt: this.taskVerifiedAt }),
      ...(this.jobVerifiedAt === undefined ? {} : { jobVerifiedAt: this.jobVerifiedAt }),
    };
  }
}

export interface WorkSummary {
  taskCount: number;
  activeTaskCount: number;
  directActiveTaskCount: number;
  descendantActiveTaskCount: number;
  backgroundAgentCount: number;
  turnBoundAgentCount: number;
  unknownLifetimeAgentCount: number;
  partialTasks: boolean;
  jobCount: number;
  activeJobCount: number;
  attentionJobCount: number;
  unreadJobCount: number;
  stale: boolean;
  taskAvailability: ProjectionAvailability;
  jobAvailability: ProjectionAvailability;
  taskControlsAvailable: boolean;
  jobControlsAvailable: boolean;
  /** The recursive tree is authoritative once ready; session tasks otherwise describe this session only. */
  agentSource: 'task-tree' | 'session' | 'none';
}

/** Facts for the dock; presentation never re-counts or re-classifies projection data. */
export interface BackgroundWorkSelection {
  /** Background subagents and background tool runs alike; kind is on `summary.kind`. */
  agents: readonly TaskNode[];
  jobs: readonly DetachedJob[];
  attentionJobs: readonly DetachedJob[];
  unreadJobs: readonly DetachedJob[];
  hasActiveWork: boolean;
  partialAgents: boolean;
  taskAvailability: ProjectionAvailability;
  jobAvailability: ProjectionAvailability;
  transportStale: boolean;
  taskFactsStale: boolean;
  jobFactsStale: boolean;
}

const agentTask = (node: TaskNode): boolean => node.summary.kind === 'subagent';
const activeTask = (node: TaskNode): boolean => agentTask(node) && node.summary.state === 'running';
const activeJob = (job: DetachedJob): boolean => ['starting', 'running', 'stopping'].includes(job.state);
// The background-work area (dock and composer) shows a running tool run
// next to a running subagent, each with its own stop control; the aggregate
// counts below stay subagent-scoped so an existing "N agents" figure keeps
// meaning what it always has.
const backgroundWorkTask = (node: TaskNode): boolean =>
  node.summary.kind === 'subagent' || node.summary.kind === 'tool-run';

/** Explicit background lifetime is required; unknown lifetime remains in the task tree. */
// Only running background agents are dock rows; finished ones stay in the sidebar task tree.
export function selectBackgroundWork(state: WorkProjectionState): BackgroundWorkSelection {
  const seen = new Set<string>();
  const agents = state.tasks.filter((node) => {
    if (!backgroundWorkTask(node) || node.lifetime !== 'background' || node.summary.state !== 'running') return false;
    const key = taskKey(node.ref);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return {
    agents,
    jobs: state.jobs,
    attentionJobs: state.jobs.filter((job) => job.state === 'failed' || job.state === 'lost' || job.state === 'unknown'),
    unreadJobs: state.jobs.filter((job) => job.output.unreadBytes > 0),
    hasActiveWork: agents.length > 0 || state.jobs.some(activeJob),
    partialAgents: state.taskTree !== 'ready' || !state.discoveryComplete || state.tasks.some((node) => node.parentage === 'unresolved'),
    taskAvailability: state.taskTree,
    jobAvailability: state.detachedJobs,
    transportStale: state.stale,
    taskFactsStale: state.taskFactsStale,
    jobFactsStale: state.jobFactsStale,
  };
}

/** Counts canonical TaskRef executions once and never folds process jobs into agents. */
export function selectWorkSummary(state: WorkProjectionState, sessionTasks?: readonly TaskSummary[]): WorkSummary {
  // `Session.tasks` is the compatibility feed for one current session. It has
  // no parentage, lifetime, or execution-control facts, so it can only fill
  // the compact local count while recursive inspection is unavailable.
  const fallbackTaskIds = new Set<string>();
  let fallbackActiveTaskCount = 0;
  const useSessionTasks = state.taskTree !== 'ready' && sessionTasks !== undefined;
  // The compat feed is the only surface available while the recursive tree
  // is unready, so a background tool run has to count here too or it is
  // invisible everywhere, which is the bug this fallback exists to avoid.
  if (useSessionTasks) for (const task of sessionTasks) {
    if (!(task.kind === 'subagent' || task.kind === 'tool-run') || fallbackTaskIds.has(task.taskId)) continue;
    fallbackTaskIds.add(task.taskId);
    if (task.state === 'running') fallbackActiveTaskCount += 1;
  }
  const taskIds = new Set<string>();
  let activeTaskCount = 0; let directActiveTaskCount = 0; let descendantActiveTaskCount = 0; let backgroundAgentCount = 0;
  let turnBoundAgentCount = 0; let unknownLifetimeAgentCount = 0;
  for (const node of state.tasks) {
    if (!agentTask(node)) continue;
    const id = taskKey(node.ref);
    if (taskIds.has(id)) continue;
    taskIds.add(id);
    if (activeTask(node)) {
      activeTaskCount += 1;
      // Only a verified parent edge proves a scope. An unparented or
      // unresolved record is included in the unique active total but is not
      // silently promoted to direct work or a descendant rollup.
      if (node.parentage === 'verified' && node.parent?.kind === 'session') directActiveTaskCount += 1;
      if (node.parentage === 'verified' && node.parent?.kind === 'task') descendantActiveTaskCount += 1;
      if (node.lifetime === 'background') backgroundAgentCount += 1;
      if (node.lifetime === 'turn-bound') turnBoundAgentCount += 1;
      if (node.lifetime === 'unknown') unknownLifetimeAgentCount += 1;
    }
  }
  const background = selectBackgroundWork(state);
  const jobs = background.jobs;
  return {
    taskCount: useSessionTasks ? fallbackTaskIds.size : taskIds.size,
    activeTaskCount: useSessionTasks ? fallbackActiveTaskCount : activeTaskCount,
    directActiveTaskCount: useSessionTasks ? 0 : directActiveTaskCount,
    descendantActiveTaskCount: useSessionTasks ? 0 : descendantActiveTaskCount,
    backgroundAgentCount: useSessionTasks ? 0 : backgroundAgentCount,
    turnBoundAgentCount: useSessionTasks ? 0 : turnBoundAgentCount,
    unknownLifetimeAgentCount: useSessionTasks ? 0 : unknownLifetimeAgentCount,
    partialTasks: useSessionTasks || state.taskTree !== 'ready' || !state.discoveryComplete || state.tasks.some((node) => node.parentage === 'unresolved'),
    jobCount: jobs.length, activeJobCount: jobs.filter(activeJob).length,
    attentionJobCount: background.attentionJobs.length, unreadJobCount: background.unreadJobs.length,
    stale: state.stale,
    taskAvailability: state.taskTree, jobAvailability: state.detachedJobs,
    taskControlsAvailable: !useSessionTasks && !state.stale && state.taskTree === 'ready',
    jobControlsAvailable: !state.stale && state.detachedJobs === 'ready',
    agentSource: useSessionTasks ? fallbackTaskIds.size > 0 ? 'session' : 'none' : taskIds.size > 0 ? 'task-tree' : 'none',
  };
}

/** The composer uses the exact same counts as the dock; it has no second aggregate. */
export const selectComposerWorkSummary = selectWorkSummary;
