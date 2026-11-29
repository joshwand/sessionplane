// Compact, shared-projection summary above the composer. The fallback for an
// unavailable task tree can inspect only direct current-session subagents.

import { useEffect, useId, useMemo, useState } from 'react';

import { formatDuration, type TaskSummary } from '@sessionplane/protocol';

import { formatTokenCount } from './delegation.js';
import { selectComposerWorkSummary, type WorkProjectionState } from './work-projection.js';

export interface ComposerWorkSummaryProps {
  permissionCount: number;
  state: WorkProjectionState;
  sessionTasks?: readonly TaskSummary[];
  /** Resets fallback disclosure state when the owning conversation changes. */
  sessionKey?: string | undefined;
  /** Opens the provider-supported inspection route for a current-session subagent. */
  onInspectSessionTask?(task: TaskSummary): void;
  onOpenBackgroundWork(): void;
}

function plural(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? '' : 's'}`;
}

function agentDetail(summary: ReturnType<typeof selectComposerWorkSummary>): string {
  const scopes: string[] = [];
  if (summary.directActiveTaskCount > 0) scopes.push(`${summary.directActiveTaskCount} direct`);
  if (summary.descendantActiveTaskCount > 0) scopes.push(`${plural(summary.descendantActiveTaskCount, 'descendant')}`);
  if (summary.backgroundAgentCount > 0) scopes.push(`${summary.backgroundAgentCount} background`);
  // Task lifetime does not prove this is the owner's current turn. Keep the
  // provider's durable term rather than promising a relationship we lack.
  if (summary.turnBoundAgentCount > 0) scopes.push(`${summary.turnBoundAgentCount} turn-bound`);
  if (summary.unknownLifetimeAgentCount > 0) scopes.push(`${summary.unknownLifetimeAgentCount} unknown lifetime`);
  return scopes.join(' · ');
}

function agentLabel(summary: ReturnType<typeof selectComposerWorkSummary>, agentCountKnown: boolean): string {
  if (!agentCountKnown) return 'Agents · —';
  return `Agents · ${summary.activeTaskCount} active${summary.agentSource === 'session' ? ' in this session' : agentDetail(summary) === '' ? '' : ` · ${agentDetail(summary)}`}`;
}

function taskStateLabel(state: TaskSummary['state']): string {
  switch (state) {
    case 'ok': return 'completed';
    case 'error': return 'failed';
    default: return state;
  }
}

function taskProgress(task: TaskSummary): string {
  const progress = [
    task.detail,
    task.lastToolName === undefined ? undefined : `Using ${task.lastToolName}`,
    task.stepCount === undefined ? undefined : `${task.stepCount} ${task.stepCount === 1 ? 'step' : 'steps'}`,
    task.tokens === undefined ? undefined : formatTokenCount(task.tokens),
    task.elapsedMs === undefined ? undefined : formatDuration(task.elapsedMs),
  ].filter((part): part is string => part !== undefined && part.length > 0);
  return progress.join(' · ');
}

/**
 * The compat feed is the only surface available while the recursive task
 * tree is unready, so a background tool run has to appear here alongside a
 * subagent or it is invisible everywhere — the bug this list exists to fix.
 */
function sessionAgents(tasks: readonly TaskSummary[] | undefined): TaskSummary[] {
  const taskIds = new Set<string>();
  return (tasks ?? []).filter((task) => {
    if (!(task.kind === 'subagent' || task.kind === 'tool-run') || taskIds.has(task.taskId)) return false;
    taskIds.add(task.taskId);
    return true;
  });
}

/** Same kind convention the sidebar rows use, so a tool run reads the same way in both places. */
function sessionAgentKindLabel(kind: TaskSummary['kind']): string {
  return kind === 'tool-run' ? 'RUN' : 'AGENT';
}

function SessionAgentRow({ task, onInspectSessionTask }: { task: TaskSummary; onInspectSessionTask: ((task: TaskSummary) => void) | undefined }): JSX.Element {
  const progress = taskProgress(task);
  return (
    <li className="composer-work-agent-detail">
      <span className="background-work-kind">{sessionAgentKindLabel(task.kind)}</span>
      <span className="composer-work-agent-label">{task.label}</span>
      <span className="composer-work-agent-state">{taskStateLabel(task.state)}</span>
      {progress.length > 0 && <span className="composer-work-agent-progress">{progress}</span>}
      {onInspectSessionTask !== undefined && (
        <button type="button" className="composer-work-agent-open" onClick={() => onInspectSessionTask(task)}>
          Inspect
        </button>
      )}
    </li>
  );
}

/** How long a watched agent stays listed after it settles before moving behind 'show N closed'. */
export const SETTLED_AGENT_GRACE_MS = 30_000;

/** Uses the dock's canonical counts; it never reduces task or job records itself. */
export function ComposerWorkSummary({ permissionCount, state, sessionTasks, sessionKey, onInspectSessionTask, onOpenBackgroundWork }: ComposerWorkSummaryProps): JSX.Element | null {
  const summary = useMemo(() => selectComposerWorkSummary(state, sessionTasks), [state, sessionTasks]);
  const [sessionDetailsOpen, setSessionDetailsOpen] = useState(false);
  const [openedSessionKey, setOpenedSessionKey] = useState<string | undefined>();
  const sessionDetailsId = useId();
  const fallbackAgents = useMemo(() => sessionAgents(sessionTasks), [sessionTasks]);
  // A chip the user is watching should not have rows vanish the instant an
  // agent finishes. An agent seen running while the disclosure is open is
  // watched; once it settles it stays listed for SETTLED_AGENT_GRACE_MS, then
  // moves behind the 'show N closed' control. Running agents are always listed.
  // Collapsing the disclosure or changing session clears all watched state.
  const [watchedAgentIds, setWatchedAgentIds] = useState<ReadonlySet<string>>(() => new Set());
  const [settledAt, setSettledAt] = useState<ReadonlyMap<string, number>>(() => new Map());
  const [now, setNow] = useState(() => Date.now());
  const [showClosedAgents, setShowClosedAgents] = useState(false);
  const clearWatchedState = (): void => {
    setWatchedAgentIds(new Set());
    setSettledAt(new Map());
    setShowClosedAgents(false);
  };
  useEffect(clearWatchedState, [sessionKey]);
  useEffect(() => {
    if (!(sessionDetailsOpen && openedSessionKey === sessionKey)) return;
    const runningIds = fallbackAgents.filter((agent) => agent.state === 'running').map((agent) => agent.taskId);
    if (runningIds.length === 0) return;
    setWatchedAgentIds((previous) => {
      if (runningIds.every((id) => previous.has(id))) return previous;
      return new Set([...previous, ...runningIds]);
    });
  }, [sessionDetailsOpen, openedSessionKey, sessionKey, fallbackAgents]);
  // Records when each watched agent was first seen settled.
  useEffect(() => {
    setSettledAt((previous) => {
      const stamp = Date.now();
      const next = new Map<string, number>();
      for (const agent of fallbackAgents) {
        if (agent.state === 'running' || !watchedAgentIds.has(agent.taskId)) continue;
        next.set(agent.taskId, previous.get(agent.taskId) ?? stamp);
      }
      const unchanged = next.size === previous.size && [...next].every(([id, at]) => previous.get(id) === at);
      return unchanged ? previous : next;
    });
  }, [fallbackAgents, watchedAgentIds]);
  // Re-renders once the earliest pending grace period has passed.
  useEffect(() => {
    const pending = [...settledAt.values()].filter((at) => at + SETTLED_AGENT_GRACE_MS > now);
    if (pending.length === 0) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, Math.min(...pending) + SETTLED_AGENT_GRACE_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [settledAt, now]);
  const isLingering = (agent: TaskSummary): boolean => {
    if (!watchedAgentIds.has(agent.taskId)) return false;
    const at = settledAt.get(agent.taskId);
    return at === undefined || at + SETTLED_AGENT_GRACE_MS > now;
  };
  const visibleFallbackAgents = fallbackAgents.filter((agent) => agent.state === 'running' || isLingering(agent));
  const closedFallbackAgents = fallbackAgents.filter((agent) => agent.state !== 'running' && !isLingering(agent));
  const agentsKnown = summary.taskAvailability === 'ready';
  const jobsKnown = summary.jobAvailability === 'ready';
  const agentCountKnown = (agentsKnown && !summary.partialTasks) || summary.agentSource === 'session';
  // Availability states are not work evidence. In particular, a new session
  // can report loading/unsupported for both resources before it has started
  // any agent or detached job.
  const sessionFallback = summary.agentSource === 'session';
  const detailsRemainVisible = sessionFallback && sessionDetailsOpen && openedSessionKey === sessionKey && fallbackAgents.length > 0;
  const showAgents = summary.activeTaskCount > 0 || detailsRemainVisible;
  // A foreground-only agent has no row in the background dock. Do not offer a
  // button that focuses nothing; only an explicit background agent has a row
  // for this chip to reveal.
  const agentNavigates = summary.backgroundAgentCount > 0;
  const showJobs = summary.jobCount > 0;
  if (permissionCount === 0 && !showAgents && !showJobs) return null;

  return (
    <div className="composer-work-summary" role="status" aria-label="Work summary">
      {permissionCount > 0 && <span className="composer-work-chip composer-work-blocking">Waiting on you · {permissionCount}</span>}
      {showAgents && (
        sessionFallback ? (
          <div className="composer-work-session-agents">
            <button
              type="button"
              className="composer-work-chip composer-work-agents"
              aria-controls={sessionDetailsId}
              aria-expanded={sessionDetailsOpen && openedSessionKey === sessionKey}
              onClick={() => {
                const closing = sessionDetailsOpen && openedSessionKey === sessionKey;
                if (closing) clearWatchedState();
                setSessionDetailsOpen(!closing);
                setOpenedSessionKey(sessionKey);
              }}
            >
              {agentLabel(summary, agentCountKnown)}
              {summary.stale && ' · stale'}
              <span className="composer-work-agent-chevron" aria-hidden="true">{sessionDetailsOpen && openedSessionKey === sessionKey ? '▾' : '▸'}</span>
            </button>
            {sessionDetailsOpen && openedSessionKey === sessionKey && (
              <ul id={sessionDetailsId} className="composer-work-agent-details" aria-label="Current-session agents">
              {visibleFallbackAgents.map((task) => (
                <SessionAgentRow key={task.taskId} task={task} onInspectSessionTask={onInspectSessionTask} />
              ))}
              {closedFallbackAgents.length > 0 && !showClosedAgents && (
                <li className="composer-work-agent-closed-toggle">
                  <button type="button" className="composer-work-agent-show-closed" onClick={() => setShowClosedAgents(true)}>
                    Show {closedFallbackAgents.length} closed
                  </button>
                </li>
              )}
              {showClosedAgents && closedFallbackAgents.map((task) => (
                <SessionAgentRow key={task.taskId} task={task} onInspectSessionTask={onInspectSessionTask} />
              ))}
              </ul>
            )}
          </div>
        ) : (
        agentNavigates ? <button type="button" className="composer-work-chip composer-work-agents" onClick={onOpenBackgroundWork} title={summary.partialTasks ? 'Agent discovery is incomplete; show the background-work dock.' : 'Show background agents and detached jobs'}>
          {agentLabel(summary, agentCountKnown)}
          {summary.partialTasks && summary.agentSource !== 'session' && ' · partial'}
          {summary.stale && ' · stale'}
        </button> : <span className="composer-work-chip composer-work-agents" title={summary.agentSource === 'session' ? 'Current-session agent count; background and descendant details are unavailable.' : undefined}>
          {agentLabel(summary, agentCountKnown)}
          {summary.partialTasks && summary.agentSource !== 'session' && ' · partial'}
          {summary.stale && ' · stale'}
        </span>
        )
      )}
      {showJobs && (
        <button type="button" className="composer-work-chip composer-work-jobs" onClick={onOpenBackgroundWork} title={jobsKnown ? `Detached jobs survive turns: ${summary.jobCount} tracked, ${summary.attentionJobCount} need attention, ${summary.unreadJobCount} unread by agent.` : 'Detached-job status is unavailable. Show the background-work dock.'}>
          {jobsKnown ? `Detached · ${plural(summary.jobCount, 'job')} · survives turns${summary.attentionJobCount > 0 ? ` · ${summary.attentionJobCount} need${summary.attentionJobCount === 1 ? 's' : ''} attention` : ''}${summary.unreadJobCount > 0 ? ` · ${summary.unreadJobCount} unread by agent` : ''}` : 'Detached · —'}
          {summary.stale && ' · stale'}
        </button>
      )}
    </div>
  );
}
