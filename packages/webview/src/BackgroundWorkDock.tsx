import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';

import type { DetachedJob, DetachedJobOutputChunk, TaskNode, TaskRef } from '@sessionplane/protocol';

import { selectBackgroundWork, type WorkProjectionState } from './work-projection.js';

export interface BackgroundWorkDockHandle {
  /** Used by the composer eyebrow: reveal the same inspection surface and put its toggle in focus. */
  expandAndFocus(): void;
}

export interface JobOutputView {
  chunks: DetachedJobOutputChunk[];
  truncated: boolean;
  hasMore: boolean;
  end: string;
  error?: string;
}

export interface BackgroundWorkDockProps {
  state: WorkProjectionState;
  output: Readonly<Record<string, JobOutputView | undefined>>;
  onReadOutput(jobId: string): void;
  onOpenTranscript(ref: TaskRef): void;
  actionResults?: Readonly<Record<string, string | undefined>>;
  onFeedJob?(job: DetachedJob, requestId: string): void;
  onSampleJob?(job: DetachedJob, requestId: string): void;
  onSetSampling?(job: DetachedJob, mode: 'off' | 'manual', requestId: string): void;
  onStopJob?(job: DetachedJob, requestId: string): void;
  onStopTask?(node: TaskNode, requestId: string): void;
}

const taskKey = (ref: TaskRef): string => `${ref.rootSessionId}\u0000${ref.taskKey}`;

function breadcrumb(node: TaskNode, all: readonly TaskNode[]): string {
  const byRef = new Map(all.map((candidate) => [taskKey(candidate.ref), candidate]));
  const labels: string[] = [node.summary.label];
  let current = node;
  const visited = new Set([taskKey(node.ref)]);
  while (current.parent?.kind === 'task') {
    const parent = byRef.get(taskKey(current.parent.ref));
    if (parent === undefined || visited.has(taskKey(parent.ref))) break;
    labels.unshift(parent.summary.label);
    visited.add(taskKey(parent.ref));
    current = parent;
  }
  return labels.join(' › ');
}

function descendantActivity(node: TaskNode, all: readonly TaskNode[]): string | undefined {
  const descendants = new Map<string, TaskNode[]>();
  for (const candidate of all) {
    if (candidate.parent?.kind !== 'task') continue;
    const key = taskKey(candidate.parent.ref);
    descendants.set(key, [...(descendants.get(key) ?? []), candidate]);
  }
  const queue = [...(descendants.get(taskKey(node.ref)) ?? [])];
  const seen = new Set<string>();
  let running = 0;
  while (queue.length > 0) {
    const child = queue.shift();
    if (child === undefined || seen.has(taskKey(child.ref))) continue;
    seen.add(taskKey(child.ref));
    if (child.summary.state === 'running') running += 1;
    queue.push(...(descendants.get(taskKey(child.ref)) ?? []));
  }
  return running > 0 ? `${running} descendant${running === 1 ? '' : 's'} active` : undefined;
}

/** Breadth-first traversal is bounded by the received projection, never by a UI depth constant. */
function backgroundDescendants(node: TaskNode, all: readonly TaskNode[]): TaskNode[] {
  const children = new Map<string, TaskNode[]>();
  for (const candidate of all) {
    if (candidate.parent?.kind === 'task') children.set(taskKey(candidate.parent.ref), [...(children.get(taskKey(candidate.parent.ref)) ?? []), candidate]);
  }
  const result: TaskNode[] = []; const seen = new Set<string>();
  const queue = [...(children.get(taskKey(node.ref)) ?? [])];
  while (queue.length > 0) {
    const child = queue.shift();
    if (child === undefined || seen.has(taskKey(child.ref))) continue;
    seen.add(taskKey(child.ref));
    if ((child.summary.kind === 'subagent' || child.summary.kind === 'tool-run') && child.lifetime === 'background') result.push(child);
    queue.push(...(children.get(taskKey(child.ref)) ?? []));
  }
  return result;
}

/** Same kind convention the sidebar rows use, so a tool run reads the same way in both places. */
function backgroundTaskKindLabel(kind: TaskNode['summary']['kind']): string {
  return kind === 'tool-run' ? 'RUN' : 'AGENT';
}

function jobStatus(job: DetachedJob): string {
  if (job.state === 'lost') return 'lost — process is absent';
  if (job.state === 'unknown') return 'unknown — process status needs verification';
  if (job.state === 'failed') return job.exit?.reason === undefined ? 'failed' : `failed — ${job.exit.reason}`;
  return job.state;
}

function completionStatus(job: DetachedJob): string | undefined {
  const completion = job.completion;
  if (completion === undefined) return undefined;
  if (completion.state === 'delivered') return `Result delivered on exit${completion.deliveredAt === undefined ? '' : ` at ${completion.deliveredAt}`}`;
  if (completion.state === 'failed') return `Result delivery failed${completion.reason === undefined ? '' : ` — ${completion.reason}`}`;
  if (job.state === 'lost' || job.state === 'unknown') return `Result on exit awaits job-state verification${completion.reason === undefined ? '' : ` — ${completion.reason}`}`;
  if (['exited', 'failed', 'stopped'].includes(job.state)) return `Result delivery pending${completion.reason === undefined ? '' : ` — ${completion.reason}`}`;
  return `Send result on exit${completion.reason === undefined ? '' : ` — ${completion.reason}`}`;
}

function actionFailure(result: string | undefined): string | undefined {
  if (result === undefined) return undefined;
  const boundary = result.indexOf('\u0000');
  const message = boundary < 0 ? result : result.slice(boundary + 1);
  return message === '' ? undefined : message;
}

export const BackgroundWorkDock = forwardRef<BackgroundWorkDockHandle, BackgroundWorkDockProps>(function BackgroundWorkDock(
  { state, output, onReadOutput, onOpenTranscript, actionResults = {}, onFeedJob, onSampleJob, onSetSampling, onStopJob, onStopTask },
  ref,
) {
  const [expanded, setExpanded] = useState(false);
  const [openJobs, setOpenJobs] = useState<ReadonlySet<string>>(() => new Set());
  const [retainEmpty, setRetainEmpty] = useState(false);
  const [retryVersion, retryOutput] = useState(0);
  const [pendingActions, setPendingActions] = useState<ReadonlyMap<string, string>>(() => new Map());
  const pendingActionsRef = useRef<ReadonlyMap<string, string>>(new Map());
  const actionSequence = useRef(0);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const focusedRow = useRef<string | undefined>();
  const selection = useMemo(() => selectBackgroundWork(state), [state]);
  const requestedCursor = useRef(new Map<string, string>());
  const readOutputRef = useRef(onReadOutput);
  const wasTransportStale = useRef(selection.transportStale);
  readOutputRef.current = onReadOutput;
  const { agents, jobs, unreadJobs, attentionJobs: attention } = selection;
  const backgroundIds = new Set(agents.map((agent) => taskKey(agent.ref)));
  const topAgents = agents.filter((agent) => agent.parent?.kind !== 'task' || !backgroundIds.has(taskKey(agent.parent.ref)));
  const rowKeys = [...agents.map((agent) => `agent:${taskKey(agent.ref)}`), ...jobs.map((job) => `job:${job.jobId}`)];
  const beginAction = (key: string, action: (requestId: string) => void) => {
    if (pendingActionsRef.current.has(key)) return;
    // Keep this opaque identifier separate from TaskRef keys, which contain a
    // NUL separator and would make the host result envelope ambiguous.
    const requestId = `dock-action-${++actionSequence.current}`;
    const next = new Map(pendingActionsRef.current).set(key, requestId);
    pendingActionsRef.current = next;
    setPendingActions(next);
    action(requestId);
  };

  useEffect(() => {
    const completed = Object.entries(actionResults).map(([key, value]) => [key, value?.split('\u0000', 1)[0]] as const);
    if (completed.length === 0) return;
    setPendingActions((previous) => {
      const next = new Map(previous); let changed = false;
      for (const [key, requestId] of completed) if (requestId !== undefined && next.get(key) === requestId) { next.delete(key); changed = true; }
      if (changed) pendingActionsRef.current = next;
      return changed ? next : previous;
    });
  }, [actionResults]);

  useImperativeHandle(ref, () => ({
    expandAndFocus: () => {
      setExpanded(true);
      requestAnimationFrame(() => toggleRef.current?.focus());
    },
  }), []);

  // A removed focused row otherwise leaves focus on document body. The toggle
  // is the stable owner of this changing, live list.
  useEffect(() => {
    if (focusedRow.current !== undefined && !rowKeys.includes(focusedRow.current)) {
      toggleRef.current?.focus();
      focusedRow.current = undefined;
    }
  }, [rowKeys.join('|')]);

  useEffect(() => {
    if (wasTransportStale.current && !selection.transportStale) {
      for (const job of jobs) if (output[job.jobId]?.error !== undefined) requestedCursor.current.delete(job.jobId);
    }
    wasTransportStale.current = selection.transportStale;
    if (!expanded || selection.transportStale || selection.jobAvailability !== 'ready') return;
    for (const job of jobs) {
      if (!openJobs.has(job.jobId) || requestedCursor.current.get(job.jobId) === job.output.endCursor) continue;
      requestedCursor.current.set(job.jobId, job.output.endCursor);
      readOutputRef.current(job.jobId);
    }
  }, [expanded, jobs, openJobs, output, selection.transportStale, selection.jobAvailability, retryVersion]);

  const stale = selection.transportStale;
  const partial = selection.partialAgents;
  // Capability and transport diagnostics explain records that are already
  // visible; they do not themselves establish that this session has
  // background work. A fresh session commonly begins in loading or
  // unsupported states, where an empty dock would only add noise.
  // retainEmpty is deliberately separate: it keeps the stable toggle around
  // long enough to restore focus after a user-focused row disappears.
  const hasContents = agents.length > 0 || jobs.length > 0 || retainEmpty;
  if (!hasContents) return null;
  const summary = attention.length > 0
    ? `${attention.length} needs attention`
    : unreadJobs.length > 0
      ? `${unreadJobs.length} job${unreadJobs.length === 1 ? '' : 's'} unread by agent`
    : selection.taskAvailability !== 'ready' || selection.jobAvailability !== 'ready'
      ? 'details unavailable'
      : selection.hasActiveWork
        ? 'running'
        : 'quiet';

  return (
    <section className="background-work" aria-label="Background work" id="background-work-dock" onFocusCapture={(event) => {
      const row = (event.target as HTMLElement).closest<HTMLElement>('[data-background-work-row]');
      focusedRow.current = row?.dataset.backgroundWorkRow;
      if (focusedRow.current !== undefined) setRetainEmpty(true);
    }}>
      <div className="background-work-summary">
        <button
          ref={toggleRef}
          type="button"
          className="background-work-toggle"
          aria-expanded={expanded}
          aria-controls="background-work-details"
          onClick={() => setExpanded((value) => !value)}
        >
          <span aria-hidden="true">{expanded ? '⌄' : '›'}</span>
          <span className="va-eyebrow">{agents.length === 0 && selection.taskAvailability === 'ready' ? 'Detached work' : 'Background work'}</span>
          <span className="background-work-count">{selection.taskAvailability === 'ready' ? `${agents.length} agent${agents.length === 1 ? '' : 's'}` : '— agents'}</span>
          <span className="background-work-count">{selection.jobAvailability === 'ready' ? `${jobs.length} job${jobs.length === 1 ? '' : 's'}` : '— jobs'}</span>
          <span className={attention.length > 0 ? 'background-work-attention' : 'background-work-status'}>{summary}</span>
          {stale && <span className="background-work-stale">Reconnecting — status may be stale</span>}
        </button>
      </div>
      {expanded && (
        <div className="background-work-details" id="background-work-details">
          {partial && <p className="background-work-note">Agent discovery is incomplete; counts may be partial.</p>}
          {selection.taskAvailability === 'unsupported' && <p className="background-work-note">Background-agent inspection is unsupported by this daemon.</p>}
          {selection.taskAvailability === 'error' && <p className="background-work-note">Background-agent inspection could not refresh; retained facts are shown when present.</p>}
          {selection.jobAvailability === 'unsupported' && <p className="background-work-note">Detached-job inspection is unsupported by this daemon.</p>}
          {selection.jobAvailability === 'error' && <p className="background-work-note">Detached-job inspection could not refresh; retained facts are shown when present.</p>}
          {topAgents.map((agent) => (
            <article className="background-work-row background-agent" key={taskKey(agent.ref)}>
              <div className="background-work-row-main">
                <span className="background-work-kind">{backgroundTaskKindLabel(agent.summary.kind)}</span>
                <span className="background-work-label">{agent.summary.label}</span>
                <span className="background-work-state">own state: {agent.summary.state}</span>
              </div>
              <div className="background-work-meta">
                <span>{descendantActivity(agent, state.tasks) ?? 'no active descendants'}</span>
                <span title={breadcrumb(agent, state.tasks)}>path: {breadcrumb(agent, state.tasks)}</span>
              </div>
              <div className="background-work-actions">
                <button data-background-work-row={`agent:${taskKey(agent.ref)}`} type="button" onClick={() => onOpenTranscript(agent.ref)} disabled={!agent.control.canOpenTranscript}>
                  Open transcript
                </button>
                {agent.control.canStop && agent.control.stopScope === 'task' && agent.executionId !== undefined ? (
                  <button type="button" disabled={stale || selection.taskAvailability !== 'ready' || onStopTask === undefined || pendingActions.has(`task-stop:${taskKey(agent.ref)}`)} onClick={() => beginAction(`task-stop:${taskKey(agent.ref)}`, (requestId) => onStopTask?.(agent, requestId))}>Stop task</button>
                ) : <span className="background-work-note">Stop unavailable: provider cannot verify this task’s exact scope.</span>}
                {actionFailure(actionResults[`task-stop:${taskKey(agent.ref)}`]) !== undefined && <p className="background-work-action-error">{actionFailure(actionResults[`task-stop:${taskKey(agent.ref)}`])}</p>}
              </div>
              {backgroundDescendants(agent, state.tasks).length > 0 && <details className="background-work-nested"><summary>Nested background agents ({backgroundDescendants(agent, state.tasks).length})</summary>{backgroundDescendants(agent, state.tasks).map((child) => <div className="background-work-meta" key={taskKey(child.ref)}><span>{backgroundTaskKindLabel(child.summary.kind)} {child.summary.label} · own state: {child.summary.state}</span><span title={breadcrumb(child, state.tasks)}>path: {breadcrumb(child, state.tasks)}</span><button data-background-work-row={`agent:${taskKey(child.ref)}`} type="button" onClick={() => onOpenTranscript(child.ref)} disabled={!child.control.canOpenTranscript}>Open transcript</button>{child.control.canStop && child.control.stopScope === 'task' && child.executionId !== undefined ? <button type="button" disabled={stale || selection.taskAvailability !== 'ready' || onStopTask === undefined || pendingActions.has(`task-stop:${taskKey(child.ref)}`)} onClick={() => beginAction(`task-stop:${taskKey(child.ref)}`, (requestId) => onStopTask?.(child, requestId))}>Stop task</button> : <span className="background-work-note">Stop unavailable: provider cannot verify this task’s exact scope.</span>}{actionFailure(actionResults[`task-stop:${taskKey(child.ref)}`]) !== undefined && <p className="background-work-action-error">{actionFailure(actionResults[`task-stop:${taskKey(child.ref)}`])}</p>}</div>)}</details>}
            </article>
          ))}
          {jobs.map((job) => {
            const view = output[job.jobId];
            const completion = completionStatus(job);
            return (
              <article className="background-work-row background-job" key={job.jobId}>
                <div className="background-work-row-main">
                  <span className="background-work-kind">{job.kind === 'watcher' ? 'BG' : 'SH'}</span>
                  {job.ownership === 'observed' && <span className="background-work-kind observed">ADOPTED</span>}
                  <span className="background-work-label">{job.label}</span>
                  <span className={attention.includes(job) ? 'background-work-attention' : 'background-work-state'}>{jobStatus(job)}</span>
                </div>
                <div className="background-work-meta">
                  {job.command !== undefined && <span>{job.command.display}</span>}
                  {job.output.unreadBytes > 0 && <span className="background-work-unread">{job.output.unreadLines === undefined ? `${job.output.unreadBytes} byte${job.output.unreadBytes === 1 ? '' : 's'}` : `${job.output.unreadLines} line${job.output.unreadLines === 1 ? '' : 's'}`} unread by agent</span>}
                  <span>sampling: {job.sampling.mode}{job.sampling.lastSampleResult === undefined ? '' : ` (${job.sampling.lastSampleResult})`}{job.sampling.lastSampledAt === undefined ? '' : ` at ${job.sampling.lastSampledAt}`}</span>
                  <span>provenance: {job.provenance.createdBy}{job.provenance.task === undefined ? '' : ` via ${job.provenance.task.taskKey}`}</span>
                  {completion !== undefined && <span>{completion}</span>}
                </div>
                <div className="background-work-actions">
                  <button type="button" disabled={stale || job.stale !== undefined || selection.jobAvailability !== 'ready' || onFeedJob === undefined || pendingActions.has(`feed:${job.jobId}`)} onClick={() => beginAction(`feed:${job.jobId}`, (requestId) => onFeedJob?.(job, requestId))}>Feed to this session</button>
                  <button type="button" disabled={stale || job.stale !== undefined || selection.jobAvailability !== 'ready' || onSampleJob === undefined || pendingActions.has(`sample:${job.jobId}`)} onClick={() => beginAction(`sample:${job.jobId}`, (requestId) => onSampleJob?.(job, requestId))}>Sample</button>
                  <button type="button" disabled={stale || job.stale !== undefined || selection.jobAvailability !== 'ready' || onSetSampling === undefined || pendingActions.has(`sampling:${job.jobId}`)} onClick={() => beginAction(`sampling:${job.jobId}`, (requestId) => onSetSampling?.(job, job.sampling.mode === 'off' ? 'manual' : 'off', requestId))}>{job.sampling.mode === 'off' ? 'Use manual sampling' : 'Turn sampling off'}</button>
                  {job.ownership === 'managed' && job.control.canStop && job.process?.procStart !== undefined && <button type="button" disabled={stale || job.stale !== undefined || selection.jobAvailability !== 'ready' || onStopJob === undefined || pendingActions.has(`job-stop:${job.jobId}`)} onClick={() => beginAction(`job-stop:${job.jobId}`, (requestId) => onStopJob?.(job, requestId))}>Stop</button>}
                  {job.ownership === 'observed' && <span className="background-work-note">Stop unavailable: observed processes are read-only.</span>}
                  <span className="background-work-note">Periodic sampling is unavailable.</span>
                  {['feed', 'sample', 'sampling', 'job-stop'].map((action) => actionFailure(actionResults[`${action}:${job.jobId}`]) === undefined ? null : <p className="background-work-action-error" key={action}>{actionFailure(actionResults[`${action}:${job.jobId}`])}</p>)}
                </div>
                <details className="background-work-output" onToggle={(event) => {
                  const open = (event.currentTarget as HTMLDetailsElement).open;
                  setOpenJobs((previous) => {
                    if (open) return previous.has(job.jobId) ? previous : new Set([...previous, job.jobId]);
                    if (!previous.has(job.jobId)) return previous;
                    const next = new Set(previous); next.delete(job.jobId); return next;
                  });
                }}>
                  <summary data-background-work-row={`job:${job.jobId}`}>Inspect output</summary>
                  {view === undefined ? <p>Loading bounded output…</p> : <>{view.chunks.length > 0 && <pre>{view.chunks.map((chunk) => chunk.text).join('')}</pre>}{view.error !== undefined && <p>{view.error}</p>}</>}
                  {view?.truncated && <p>Earlier output was retained outside this view.</p>}
                  {view?.hasMore && <p>More retained output is available in the job log.</p>}
                  {view?.error !== undefined && <button type="button" onClick={() => { requestedCursor.current.delete(job.jobId); retryOutput((value) => value + 1); }}>Retry output read</button>}
                </details>
                <details className="background-work-output"><summary>Process details</summary><p>cwd: {job.cwd ?? 'unknown'} · PID: {job.process?.pid ?? 'unknown'}</p></details>
              </article>
            );
          })}
          {agents.length === 0 && selection.taskAvailability === 'ready' && <p className="background-work-note">No explicitly background agents.</p>}
          {jobs.length === 0 && selection.jobAvailability === 'ready' && <p className="background-work-note">No managed or observed jobs for this session.</p>}
          {agents.length === 0 && jobs.length === 0 && retainEmpty && <p className="background-work-note">No background work is currently visible.</p>}
        </div>
      )}
    </section>
  );
});
