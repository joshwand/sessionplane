// Roll a reduced chain up into the handful of numbers a collapsed delegated
// row shows: how many steps, how long, which tools, how it ended. The reducer
// already owns the chain, so this runs where the records are rather than
// making every client re-walk the items it was just sent.

import { TODO_WRITE_TOOL, chainTokens, type ChainSummary, type ChatItem } from '@sessionplane/protocol';

/**
 * Summarize a chain of reduced items — a subagent's conversation, or a run of
 * tool calls a client has grouped.
 *
 * Steps are tool calls and subagent spawns, which is what a reader counts as
 * work done; assistant text and thinking are not steps. A nested subagent
 * contributes its agentType to the tool-name list, because "Explore" is what
 * a reader recognizes there and the tool name behind it ('Agent' or, in older
 * transcripts, 'Task') is an implementation detail that says nothing.
 *
 * Duration is the span between the earliest and latest time any record in the
 * chain carries — a tool's call and its return both count, so a chain ending
 * in a long-running tool is measured to when that tool returned rather than
 * to when it started, and a nested subagent contributes the times of its own
 * records, so a chain ending in one is measured to when that subagent stopped
 * working rather than to when it was spawned. A chain whose records carry no
 * timestamps reports no duration rather than zero.
 *
 * `options.startedAt` supplies a start the items themselves cannot show. A
 * sidecar read tail-bounded holds only the end of its conversation, so the
 * earliest record in hand is not the earliest record there was, and both the
 * reported span and the start would be short by however much was dropped —
 * measured at over half an hour on a two-hour run. The loader recovers the
 * real first timestamp from the head of the file and passes it here.
 */
export function summarizeChain(
  items: readonly ChatItem[],
  options: { startedAt?: string | undefined } = {},
): ChainSummary {
  let stepCount = 0;
  const toolNames: string[] = [];
  const seenNames = new Set<string>();
  const files = new Set<string>();
  let sawError = false;
  let sawPending = false;
  let earliest: number | undefined;
  let latest: number | undefined;
  let timestamps = 0;

  const note = (value: string | undefined): void => {
    if (value === undefined) return;
    const at = Date.parse(value);
    if (!Number.isFinite(at)) return;
    timestamps += 1;
    if (earliest === undefined || at < earliest) earliest = at;
    if (latest === undefined || at > latest) latest = at;
  };

  const noteEnds = (chain: readonly ChatItem[]): void => {
    for (const item of chain) {
      note(item.timestamp);
      // A tool's return is a separate record from its call, and a chain that
      // ends in a long-running tool would otherwise be measured only up to the
      // moment that tool was invoked.
      if (item.kind === 'tool') note(item.completedAt);
      // A subagent item carries only its spawn time; the work it did is in its
      // own records, and the last of those is when the subagent finished. A
      // chain ending in a nested subagent would otherwise be measured to the
      // moment that subagent was launched.
      if (item.kind === 'subagent') noteEnds(item.items);
    }
  };

  for (const item of items) {
    noteEnds([item]);

    if (item.kind === 'tool') {
      stepCount += 1;
      if (!seenNames.has(item.name)) {
        seenNames.add(item.name);
        toolNames.push(item.name);
      }
      const filePath = item.file?.filePath;
      if (filePath !== undefined) files.add(filePath);
      if (item.status === 'error') sawError = true;
      else if (item.status === 'pending') sawPending = true;
    } else if (item.kind === 'todo') {
      // A checklist call is still a tool call. The substrate's own counter
      // (`usage.tool_uses`, which is what a live subagent row reads) includes
      // it, so a chain summarized from the transcript has to include it too:
      // otherwise the same subagent reports one step count while its task row
      // is live and a smaller one once the summary takes over.
      stepCount += 1;
      if (!seenNames.has(TODO_WRITE_TOOL)) {
        seenNames.add(TODO_WRITE_TOOL);
        toolNames.push(TODO_WRITE_TOOL);
      }
    } else if (item.kind === 'subagent') {
      stepCount += 1;
      const name = item.agentType.length > 0 ? item.agentType : 'agent';
      if (!seenNames.has(name)) {
        seenNames.add(name);
        toolNames.push(name);
      }
      if (item.status === 'error') sawError = true;
      else if (item.status === 'pending') sawPending = true;
    }
  }

  const summary: ChainSummary = {
    stepCount,
    toolNames,
    status: sawError ? 'error' : sawPending ? 'pending' : 'ok',
  };
  // A supplied start counts as a record of its own only when it is earlier
  // than everything in hand — that is the case where it says something the
  // items could not, because the window they came from opens after the
  // conversation did. A start that merely restates the first record in hand
  // must not count twice: a chain of one record would then measure itself
  // against itself and report a duration of zero where it has none.
  const startedAt = Date.parse(options.startedAt ?? '');
  if (Number.isFinite(startedAt) && (earliest === undefined || startedAt < earliest)) {
    earliest = startedAt;
    timestamps += 1;
  }

  if (earliest !== undefined) summary.startedAt = new Date(earliest).toISOString();
  if (timestamps >= 2 && earliest !== undefined && latest !== undefined) {
    summary.elapsedMs = latest - earliest;
  }
  if (files.size > 0) summary.filesTouched = files.size;
  // What the chain's own responses cost (B46), deduplicated by response id.
  // Absent when no record in hand carried usage, which is a weaker statement
  // than a chain that cost nothing.
  const tokens = chainTokens(items);
  if (tokens !== undefined) summary.tokens = tokens;
  return summary;
}
