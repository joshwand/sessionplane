// Shared state for the delegated rows (D7/D9): the session's live task rows,
// the sidecar transcripts this view has fetched, and the two actions a
// delegated row offers.
//
// The transcript cards are rendered deep inside a virtualized list, so this
// travels as context rather than as props threaded through every row. Outside
// a provider the actions still reach the host, which keeps a row usable in
// isolation.

import { createContext, useContext, type ReactNode } from 'react';

import type { ChainSummary, ChatItem, TaskSummary } from '@vsagent/protocol';

import { vscodeApi } from './bridge.js';

/** A sidecar transcript fetch, from the request to whatever it returned. */
export type SubagentTranscript =
  | { status: 'loading' }
  | { status: 'ready'; items: ChatItem[]; summary: ChainSummary }
  | { status: 'error'; message: string };

export interface DelegationContextValue {
  /**
   * The session's live task rows. Absent means no runner is attached and
   * nothing is being watched, which is not the same as an attached runner
   * with nothing running — that is an empty array.
   */
  tasks?: TaskSummary[] | undefined;
  /** True while the session has a turn in flight. */
  running: boolean;
  /** Fetched sidecar transcripts, keyed by agentId. */
  transcripts: Record<string, SubagentTranscript>;
  /**
   * Stops the daemon refused, keyed by taskId. A refusal is usually a task
   * that already settled, which the row has to say rather than sit on a
   * disabled button waiting for a state change that will never come.
   */
  taskErrors?: Record<string, string>;
  /** Ask the host to read a subagent's sidecar transcript. */
  requestTranscript: (agentId: string) => void;
  /** Ask the host to stop one delegated task, leaving the session running. */
  stopTask: (taskId: string) => void;
}

const DEFAULT_CONTEXT: DelegationContextValue = {
  running: false,
  transcripts: {},
  requestTranscript: (agentId) =>
    vscodeApi().postMessage({ type: 'loadSubagentTranscript', agentId }),
  stopTask: (taskId) => vscodeApi().postMessage({ type: 'stopTask', taskId }),
};

const DelegationContext = createContext<DelegationContextValue>(DEFAULT_CONTEXT);

export function DelegationProvider({
  value,
  children,
}: {
  value: DelegationContextValue;
  children: ReactNode;
}): JSX.Element {
  return <DelegationContext.Provider value={value}>{children}</DelegationContext.Provider>;
}

export function useDelegation(): DelegationContextValue {
  return useContext(DelegationContext);
}

type SubagentItem = Extract<ChatItem, { kind: 'subagent' }>;

/**
 * The live task row for a subagent, when the runner is driving one. The task
 * id and the sidecar agentId are the same string, so a subagent found either
 * by that id or by the tool call that spawned it is the same subagent.
 */
export function findTask(
  item: SubagentItem,
  tasks: TaskSummary[] | undefined,
): TaskSummary | undefined {
  if (tasks === undefined) return undefined;
  return tasks.find(
    (task) =>
      (item.agentId !== undefined && task.taskId === item.agentId) || task.toolUseId === item.id,
  );
}

/** Where a stat strip's numbers came from, which decides how they are explained. */
export type StatsSource = 'live' | 'cold';

export interface DelegationStats {
  source: StatsSource;
  steps?: number;
  tokens?: number;
  elapsedMs?: number;
  filesTouched?: number;
}

/**
 * The numbers for a subagent's stat strip. A live task row is the current
 * truth while the runner drives the subagent; the chain summary is what is
 * left once it has finished.
 *
 * Files touched never comes from the live path: no task event carries it, so
 * it is read off a chain summary — the one on the item, or the one that came
 * back with a fetched sidecar transcript.
 */
export function delegationStats(
  item: SubagentItem,
  task: TaskSummary | undefined,
  fetched?: ChainSummary | undefined,
): DelegationStats {
  const cold = item.summary;
  const filesTouched = fetched?.filesTouched ?? cold?.filesTouched;
  if (task !== undefined) {
    const stats: DelegationStats = { source: 'live' };
    if (task.stepCount !== undefined) stats.steps = task.stepCount;
    if (task.tokens !== undefined) stats.tokens = task.tokens;
    if (task.elapsedMs !== undefined) stats.elapsedMs = task.elapsedMs;
    if (filesTouched !== undefined) stats.filesTouched = filesTouched;
    return stats;
  }
  const stats: DelegationStats = { source: 'cold' };
  const summary = fetched ?? cold;
  if (summary !== undefined) {
    stats.steps = summary.stepCount;
    if (summary.elapsedMs !== undefined) stats.elapsedMs = summary.elapsedMs;
  }
  if (filesTouched !== undefined) stats.filesTouched = filesTouched;
  return stats;
}

/**
 * True when the parent turn is waiting on this call to return.
 *
 * The Agent tool launches most subagents asynchronously on this CLI: the
 * parent's tool_result is an acknowledgement that names the new agentId, and
 * the reply goes on without it. Some calls still return the subagent's whole
 * report as the tool_result, and those the parent does wait for. The
 * difference is visible in exactly one place — whether the call has its
 * result yet — so this reads that rather than claiming a rule about the
 * version: a call still pending inside a running turn is a call the turn has
 * not been handed back.
 */
export function blocksParentReply(item: SubagentItem, running: boolean): boolean {
  return running && item.status === 'pending';
}
