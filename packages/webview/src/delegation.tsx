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

/**
 * How a sidecar transcript is addressed. Either identifier locates it: the
 * agentId names the sidecar file directly, the toolUseId is the Agent call
 * whose result text names the agent the daemon then resolves.
 */
export interface TranscriptRef {
  agentId?: string;
  toolUseId?: string;
}

export interface DelegationContextValue {
  /**
   * The session's live task rows. Absent means no runner is attached and
   * nothing is being watched, which is not the same as an attached runner
   * with nothing running — that is an empty array.
   */
  tasks?: TaskSummary[] | undefined;
  /**
   * Fetched sidecar transcripts, keyed by every identifier they are known
   * under — the agentId, the spawning toolUseId, or both.
   */
  transcripts: Record<string, SubagentTranscript>;
  /**
   * Stops the daemon refused, keyed by taskId. A refusal is usually a task
   * that already settled, which the row has to say rather than sit on a
   * disabled button waiting for a state change that will never come.
   */
  taskErrors?: Record<string, string>;
  /**
   * Ask the host to read a subagent's sidecar transcript, by whichever
   * identifier the row holds. Roughly 30% of subagent rows never get an
   * agentId — their sidecar has no `.meta.json` — but the daemon can still
   * find the sidecar from the Agent call that spawned it, so the toolUseId
   * travels alongside.
   */
  requestTranscript: (ref: TranscriptRef) => void;
  /** Ask the host to stop one delegated task, leaving the session running. */
  stopTask: (taskId: string) => void;
}

const DEFAULT_CONTEXT: DelegationContextValue = {
  transcripts: {},
  requestTranscript: (ref) =>
    vscodeApi().postMessage({ type: 'loadSubagentTranscript', ...ref }),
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
 * Whether a task row is actually reporting numbers of its own.
 *
 * A row derived from a sidecar on disk matches a subagent item the same way a
 * runner's row does — same taskId, same toolUseId — but it carries no metrics
 * at all. Taking the live branch for one erases the chain summary's steps and
 * elapsed time from the strip and then labels the emptiness as live, so the
 * origin the daemon set rules it out, and so does a row that reports nothing:
 * there is no reading of an all-absent row under which it is the better
 * source than the summary sitting on the item.
 */
function hasLiveMetrics(task: TaskSummary): boolean {
  if (task.origin === 'transcript') return false;
  return (
    task.stepCount !== undefined || task.tokens !== undefined || task.elapsedMs !== undefined
  );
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
  if (task !== undefined && hasLiveMetrics(task)) {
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
 * The identifiers a row can open its sidecar transcript with. The subagent
 * item's own id IS the toolUseId of the Agent call that spawned it, so a row
 * with no agentId is still addressable; a row holding neither is not.
 */
export function transcriptRef(item: SubagentItem): TranscriptRef {
  const ref: TranscriptRef = {};
  if (item.agentId !== undefined) ref.agentId = item.agentId;
  if (item.id.length > 0) ref.toolUseId = item.id;
  return ref;
}

/**
 * Where a row looks its fetched transcript up. A fetch asked for by toolUseId
 * only learns the agentId from the answer, so both identifiers key the same
 * entry and the row reads whichever it has.
 */
export function transcriptKeys(item: SubagentItem): string[] {
  const keys: string[] = [];
  if (item.agentId !== undefined) keys.push(item.agentId);
  if (item.id.length > 0) keys.push(item.id);
  return keys;
}

/** The fetched transcript for a row, under either of its identifiers. */
export function findTranscript(
  item: SubagentItem,
  transcripts: Record<string, SubagentTranscript>,
): SubagentTranscript | undefined {
  for (const key of transcriptKeys(item)) {
    const found = transcripts[key];
    if (found !== undefined) return found;
  }
  return undefined;
}
