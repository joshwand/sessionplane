// Compact, shared-projection summary above the composer. Detailed inspection
// remains in BackgroundWorkDock; this component only names live categories.

import { useMemo } from 'react';

import { selectComposerWorkSummary, type WorkProjectionState } from './work-projection.js';

export interface ComposerWorkSummaryProps {
  permissionCount: number;
  state: WorkProjectionState;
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

/** Uses the dock's canonical counts; it never reduces task or job records itself. */
export function ComposerWorkSummary({ permissionCount, state, onOpenBackgroundWork }: ComposerWorkSummaryProps): JSX.Element | null {
  const summary = useMemo(() => selectComposerWorkSummary(state), [state]);
  const agentsKnown = summary.taskAvailability === 'ready';
  const jobsKnown = summary.jobAvailability === 'ready';
  const agentCountKnown = agentsKnown && !summary.partialTasks;
  const showAgents = summary.activeTaskCount > 0 || summary.partialTasks || !agentsKnown;
  // A foreground-only agent has no row in the background dock. Do not offer a
  // button that focuses nothing; partial/unavailable diagnostics do belong in
  // that dock, as do explicit background agents.
  const agentNavigates = summary.backgroundAgentCount > 0 || summary.partialTasks || !agentsKnown;
  // Retained empty facts must still name a broken connection. Otherwise a
  // stale projection reads like verified quiet work simply because its last
  // successful job list happened to be empty.
  const showJobs = summary.jobCount > 0 || !jobsKnown || summary.stale;
  if (permissionCount === 0 && !showAgents && !showJobs) return null;

  return (
    <div className="composer-work-summary" role="status" aria-label="Work summary">
      {permissionCount > 0 && <span className="composer-work-chip composer-work-blocking">Waiting on you · {permissionCount}</span>}
      {showAgents && (
        agentNavigates ? <button type="button" className="composer-work-chip composer-work-agents" onClick={onOpenBackgroundWork} title={summary.partialTasks ? 'Agent discovery is incomplete; show the background-work dock.' : 'Show background agents and detached jobs'}>
          {agentCountKnown ? `Agents · ${summary.activeTaskCount} active${agentDetail(summary) === '' ? '' : ` · ${agentDetail(summary)}`}` : 'Agents · —'}
          {summary.partialTasks && ' · partial'}
          {summary.stale && ' · stale'}
        </button> : <span className="composer-work-chip composer-work-agents">
          {agentCountKnown ? `Agents · ${summary.activeTaskCount} active${agentDetail(summary) === '' ? '' : ` · ${agentDetail(summary)}`}` : 'Agents · —'}
          {summary.partialTasks && ' · partial'}
          {summary.stale && ' · stale'}
        </span>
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
