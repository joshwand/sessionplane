import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';

import type { DetachedJob, DetachedJobOutputChunk, TaskNode, TaskRef } from '@vsagent/protocol';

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

function jobStatus(job: DetachedJob): string {
  if (job.state === 'lost') return 'lost — process is absent';
  if (job.state === 'unknown') return 'unknown — process status needs verification';
  if (job.state === 'failed') return job.exit?.reason === undefined ? 'failed' : `failed — ${job.exit.reason}`;
  return job.state;
}

export const BackgroundWorkDock = forwardRef<BackgroundWorkDockHandle, BackgroundWorkDockProps>(function BackgroundWorkDock(
  { state, output, onReadOutput, onOpenTranscript },
  ref,
) {
  const [expanded, setExpanded] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const focusedRow = useRef<string | undefined>();
  const selection = useMemo(() => selectBackgroundWork(state), [state]);
  const { agents, jobs, unreadJobs, attentionJobs: attention } = selection;
  const rowKeys = [...agents.map((agent) => `agent:${taskKey(agent.ref)}`), ...jobs.map((job) => `job:${job.jobId}`)];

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
    if (!expanded) return;
    for (const job of jobs) {
      const current = output[job.jobId];
      if (current !== undefined && current.end !== job.output.endCursor) onReadOutput(job.jobId);
    }
  }, [expanded, jobs, output, onReadOutput]);

  const stale = selection.transportStale;
  const partial = selection.partialAgents;
  const hasContents = agents.length > 0 || jobs.length > 0 || stale || partial;
  if (!hasContents) return null;
  const summary = attention.length > 0
    ? `${attention.length} needs attention`
    : unreadJobs.length > 0
      ? `${unreadJobs.length} job${unreadJobs.length === 1 ? '' : 's'} unread by agent`
      : selection.hasActiveWork
        ? 'running'
        : 'quiet';

  return (
    <section className="background-work" aria-label="Background work" id="background-work-dock" onFocusCapture={(event) => {
      const row = (event.target as HTMLElement).closest<HTMLElement>('[data-background-work-row]');
      focusedRow.current = row?.dataset.backgroundWorkRow;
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
          <span className="va-eyebrow">{agents.length === 0 ? 'Detached work' : 'Background work'}</span>
          <span className="background-work-count">{agents.length} agent{agents.length === 1 ? '' : 's'}</span>
          <span className="background-work-count">{jobs.length} job{jobs.length === 1 ? '' : 's'}</span>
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
          {agents.map((agent) => (
            <article className="background-work-row background-agent" key={taskKey(agent.ref)}>
              <div className="background-work-row-main">
                <span className="background-work-kind">AGENT</span>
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
              </div>
            </article>
          ))}
          {jobs.map((job) => {
            const view = output[job.jobId];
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
                  {job.output.unreadBytes > 0 && <span className="background-work-unread">{job.output.unreadLines === undefined ? `${job.output.unreadBytes} bytes` : `${job.output.unreadLines} lines`} unread by agent</span>}
                  <span>sampling: {job.sampling.mode}{job.sampling.lastSampleResult === undefined ? '' : ` (${job.sampling.lastSampleResult})`}{job.sampling.lastSampledAt === undefined ? '' : ` at ${job.sampling.lastSampledAt}`}</span>
                  <span>provenance: {job.provenance.createdBy}{job.provenance.task === undefined ? '' : ` via ${job.provenance.task.taskKey}`}</span>
                </div>
                <details className="background-work-output" onToggle={(event) => {
                  if ((event.currentTarget as HTMLDetailsElement).open && output[job.jobId] === undefined) onReadOutput(job.jobId);
                }}>
                  <summary data-background-work-row={`job:${job.jobId}`}>Inspect output</summary>
                  {view === undefined ? <p>Loading bounded output…</p> : <>{view.chunks.length > 0 && <pre>{view.chunks.map((chunk) => chunk.text).join('')}</pre>}{view.error !== undefined && <p>{view.error}</p>}</>}
                  {view?.truncated && <p>Earlier output was retained outside this view.</p>}
                  {view?.hasMore && <p>More retained output is available in the job log.</p>}
                </details>
                <details className="background-work-output"><summary>Process details</summary><p>cwd: {job.cwd ?? 'unknown'} · PID: {job.process?.pid ?? 'unknown'}</p></details>
              </article>
            );
          })}
          {agents.length === 0 && selection.taskAvailability === 'ready' && <p className="background-work-note">No explicitly background agents.</p>}
          {jobs.length === 0 && selection.jobAvailability === 'ready' && <p className="background-work-note">No managed or observed jobs for this session.</p>}
        </div>
      )}
    </section>
  );
});
