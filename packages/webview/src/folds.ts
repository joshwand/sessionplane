// Grouping and rollup for the delegated fold (D7). A run of tool calls is one
// row in the transcript rather than one row per call, and both a tool run and
// a subagent report the same handful of numbers when collapsed.
//
// The rollup mirrors what the daemon computes for a subagent chain, because a
// tool run has no daemon-side chain to summarize: it is a grouping this view
// invents out of items it already holds. The wording of the numbers is not
// reinvented here — `formatChainSummary` from the protocol package owns that,
// so a folded tool run and a folded subagent read identically.

import { TODO_WRITE_TOOL, chainTokens, type ChainSummary, type ChatItem } from '@sessionplane/protocol';
import { isFileEdit, toolFiles, toolLabel } from './toolText.js';

export type ToolItem = Extract<ChatItem, { kind: 'tool' }>;

/**
 * How many consecutive tool calls it takes before they collapse into one fold.
 * Below this the individual cards say more than a rollup would: a fold over
 * two calls hides as much as it summarizes.
 */
export const MIN_FOLDED_CHAIN_TOOLS = 3;

/** A row of the transcript list: one item, or a folded run of tool calls. */
export type TranscriptRow =
  | { kind: 'item'; id: string; item: ChatItem }
  | { kind: 'tool-chain'; id: string; items: ToolItem[] };

/**
 * Fold consecutive tool calls into chain rows, leaving everything else as its
 * own row. A chain's id is its first call's id, so the row keeps its identity
 * as later calls join it and the virtualizer does not remount the fold under
 * the reader.
 *
 * `startsRow` names items that must begin their own row rather than joining
 * the run before them. Backward paging uses it to hold the seam between the
 * loaded window and a page prepended above it: without the seam a prepended
 * run of tool calls merges into the leading fold, which changes that fold's
 * id — remounting it and discarding its measured height — and adds no row, so
 * a page can load with nothing to show for it.
 */
export function groupRows(
  items: readonly ChatItem[],
  startsRow?: ReadonlySet<string>,
): TranscriptRow[] {
  const rows: TranscriptRow[] = [];
  let run: ToolItem[] = [];

  const flush = (): void => {
    if (run.length >= MIN_FOLDED_CHAIN_TOOLS) {
      rows.push({ kind: 'tool-chain', id: `chain:${run[0]!.id}`, items: run });
    } else {
      for (const tool of run) rows.push({ kind: 'item', id: tool.id, item: tool });
    }
    run = [];
  };

  for (const item of items) {
    if (item.kind === 'tool' && !isFileEdit(item)) {
      if (startsRow?.has(item.id) === true) flush();
      run.push(item);
      continue;
    }
    flush();
    rows.push({ kind: 'item', id: item.id, item });
  }
  flush();
  return rows;
}

/**
 * Roll a chain of items up into the numbers a collapsed row shows. Steps are
 * tool calls and subagent spawns — the work done — while assistant text and
 * thinking are not steps.
 *
 * Duration spans the earliest to the latest time any record in the chain
 * carries, and a tool's call and its return are two such records, so a chain
 * ending in a long command is measured to when that command returned rather
 * than to when it started. A nested subagent carries only its spawn time, so
 * its own records are read too — a chain ending in one is measured to when
 * that subagent stopped working, not to when it was launched. A chain whose
 * items carry no timestamps reports no duration rather than zero.
 *
 * This has to agree with the transcript package's `summarizeChain` on
 * identical input: the same collapsed row is worded by whichever of the two
 * produced its numbers, and a reader must not see the figure change when a
 * fetched sidecar replaces a locally grouped run.
 */
export function summarizeItems(items: readonly ChatItem[]): ChainSummary {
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
      // A tool's return is a separate record from its call.
      if (item.kind === 'tool') note(item.completedAt);
      // A subagent item carries only its spawn time; when it finished is in
      // the last of its own records.
      if (item.kind === 'subagent') noteEnds(item.items);
    }
  };

  for (const item of items) {
    noteEnds([item]);
    if (item.kind === 'tool') {
      stepCount += 1;
      const name = toolLabel(item);
      if (!seenNames.has(name)) {
        seenNames.add(name);
        toolNames.push(name);
      }
      for (const file of toolFiles(item)) {
        if (file.filePath !== undefined) files.add(file.filePath);
      }
      if (item.status === 'error') sawError = true;
      else if (item.status === 'pending') sawPending = true;
    } else if (item.kind === 'todo') {
      // Counted for the same reason the transcript package counts it: the
      // substrate's live `usage.tool_uses` includes a checklist call, so a
      // rollup that dropped it would make the number fall when a live task row
      // gives way to this summary.
      stepCount += 1;
      if (!seenNames.has(TODO_WRITE_TOOL)) {
        seenNames.add(TODO_WRITE_TOOL);
        toolNames.push(TODO_WRITE_TOOL);
      }
    } else if (item.kind === 'subagent') {
      stepCount += 1;
      // A reader recognizes 'Explore', not the 'Agent'/'Task' tool behind it.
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
  // The start is reported alongside the span for the same reason the
  // transcript package reports it: a live lane reads it against the clock.
  // Nothing here can recover a start the items do not carry — a locally
  // grouped run is never tail-bounded — so this is always the earliest record
  // in hand, which for these inputs is what summarizeChain says too.
  if (earliest !== undefined) summary.startedAt = new Date(earliest).toISOString();
  if (timestamps >= 2 && earliest !== undefined && latest !== undefined) {
    summary.elapsedMs = latest - earliest;
  }
  if (files.size > 0) summary.filesTouched = files.size;
  // Token cost comes from the shared counter in the protocol package rather
  // than a second implementation here, because this rollup and the transcript
  // package's have to produce the same number for the same items.
  const tokens = chainTokens(items);
  if (tokens !== undefined) summary.tokens = tokens;
  return summary;
}

/**
 * The id of the checklist card that should render open in one chain: the last
 * one written. Empty when the chain has none, which is the ordinary case.
 *
 * Every TodoWrite call restates the whole list, so a conversation that ticked
 * seven boxes holds seven of these items. Only the newest describes the work as
 * it stands; the ones behind it are the states it passed through and collapse
 * to a line each. Which is newest is a property of the chain rather than of any
 * one item, and it moves when a backward page is prepended, so it is derived on
 * every render rather than stamped onto the items when they were reduced.
 *
 * Scoped to one chain on purpose. A subagent keeps its own checklist — it is
 * doing different work, and its last entry is current for that panel even
 * though items appear below it in the parent conversation — and a subagent's
 * chain may not be in the parent's item list at all, since a sidecar fetched on
 * demand arrives separately. So each renderer of a chain derives its own set
 * over the items it is actually drawing rather than a single walk trying to
 * reach conversations it cannot see.
 */
export function openTodoIds(items: readonly ChatItem[]): ReadonlySet<string> {
  let latest: string | undefined;
  for (const item of items) {
    if (item.kind === 'todo') latest = item.id;
  }
  return latest === undefined ? new Set() : new Set([latest]);
}

/** Worst outcome in a chain, which is how a collapsed row is glyphed. */
export function chainStatus(items: readonly ToolItem[]): 'pending' | 'ok' | 'error' {
  let pending = false;
  for (const item of items) {
    if (item.status === 'error') return 'error';
    if (item.status === 'pending') pending = true;
  }
  return pending ? 'pending' : 'ok';
}
