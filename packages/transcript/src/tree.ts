// The uuid/parentUuid chain in a transcript forms a tree: rewinds and branch
// edits create multiple children under one parent. Rendering "the" conversation
// means picking the active leaf and walking back to the root.

import type { ParsedLine } from './parser.js';
import type { RawContentBlock } from './raw.js';

/** Any parsed line that participates in the message tree (has a uuid). */
export type RecordLine = Extract<
  ParsedLine,
  { kind: 'assistant' | 'user' | 'attachment' | 'progress' | 'system' }
>;

/** Whether a parsed line is a transcript record (participates in the message tree). */
export function isRecordLine(parsed: ParsedLine): parsed is RecordLine {
  return (
    parsed.kind === 'assistant' ||
    parsed.kind === 'user' ||
    parsed.kind === 'attachment' ||
    parsed.kind === 'progress' ||
    parsed.kind === 'system'
  );
}

/**
 * The uuid this record hangs off for chain purposes.
 *
 * A /compact boundary is written with `parentUuid: null` and the pre-compaction
 * leaf in `logicalParentUuid`. Following only `parentUuid` there would make the
 * boundary a second root and hide every pre-compaction record, so the logical
 * link stands in whenever the structural one is absent.
 */
export function effectiveParentUuid(record: RecordLine): string | undefined {
  const parent = record.line.parentUuid;
  if (typeof parent === 'string') return parent;
  const logical = record.line.logicalParentUuid;
  return typeof logical === 'string' ? logical : undefined;
}

export interface TranscriptTree {
  byUuid: Map<string, RecordLine>;
  children: Map<string, string[]>; // parentUuid -> child uuids in file order
  /**
   * Uuids naming no effective parent at all, in file order. A record whose
   * parent uuid is named but absent from the file — a compact boundary in a
   * transcript that starts mid-history — is not a root by this definition, so
   * a file can have none. The chain walks handle that: they stop at the
   * missing uuid and return what they have.
   */
  roots: string[];
  /** leafUuid from the last `last-prompt` marker seen, if any. */
  markedLeaf?: string;
  /** uuid of the last record in file order (fallback leaf). */
  lastRecordUuid?: string;
}

export function buildTree(lines: Iterable<ParsedLine>): TranscriptTree {
  const byUuid = new Map<string, RecordLine>();
  const children = new Map<string, string[]>();
  const roots: string[] = [];
  let markedLeaf: string | undefined;
  let lastRecordUuid: string | undefined;

  for (const parsed of lines) {
    if (parsed.kind === 'marker') {
      if (parsed.line.type === 'last-prompt' && typeof parsed.line['leafUuid'] === 'string') {
        markedLeaf = parsed.line['leafUuid'] as string;
      }
      continue;
    }
    if (
      parsed.kind !== 'assistant' &&
      parsed.kind !== 'user' &&
      parsed.kind !== 'attachment' &&
      parsed.kind !== 'progress' &&
      parsed.kind !== 'system'
    ) {
      continue;
    }
    const uuid = parsed.line.uuid;
    if (typeof uuid !== 'string') continue;
    // Forked transcripts can repeat uuids (copied history); first occurrence wins,
    // later duplicates are the same content re-written with a new sessionId.
    if (!byUuid.has(uuid)) {
      byUuid.set(uuid, parsed);
      const parent = effectiveParentUuid(parsed);
      if (parent !== undefined) {
        const list = children.get(parent);
        if (list) list.push(uuid);
        else children.set(parent, [uuid]);
      } else {
        roots.push(uuid);
      }
    }
    lastRecordUuid = uuid;
  }

  const tree: TranscriptTree = { byUuid, children, roots };
  if (markedLeaf !== undefined) tree.markedLeaf = markedLeaf;
  if (lastRecordUuid !== undefined) tree.lastRecordUuid = lastRecordUuid;
  return tree;
}

/** Content blocks of a record's message, empty when the content is a plain string. */
function contentBlocks(record: RecordLine): RawContentBlock[] {
  if (record.kind !== 'assistant' && record.kind !== 'user') return [];
  const content = record.line.message?.content;
  return Array.isArray(content) ? content : [];
}

function messageIdOf(record: RecordLine): string | undefined {
  if (record.kind !== 'assistant') return undefined;
  const id = record.line.message?.id;
  return typeof id === 'string' && id.length > 0 ? id : undefined;
}

/** Whether a record is attachment-like: hook output and similar, never part of a turn's dialogue. */
function isAnnotation(record: RecordLine): boolean {
  return record.kind === 'attachment' || record.kind === 'progress' || record.kind === 'system';
}

/**
 * Whether a record is the root of a parallel-result side branch.
 *
 * One API response with several tool calls is written as one assistant record
 * per tool_use block, chained one after another and sharing `message.id`, while
 * each tool_result hangs off the assistant record holding its own tool_use. For
 * every call but the last, the result is therefore a child of an assistant
 * record that also has a later sibling from the same response: a side branch
 * that the main parent chain never visits. A rewind or fork never has that
 * shape, since it forks at a user record rather than between the tool_use
 * records of one response.
 */
function isParallelResultRoot(tree: TranscriptTree, uuid: string): boolean {
  const record = tree.byUuid.get(uuid);
  if (!record || record.kind !== 'user') return false;
  const resultIds: string[] = [];
  for (const block of contentBlocks(record)) {
    if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
      resultIds.push(block.tool_use_id);
    }
  }
  if (resultIds.length === 0) return false;
  const parentUuid = record.line.parentUuid;
  if (typeof parentUuid !== 'string') return false;
  const parent = tree.byUuid.get(parentUuid);
  if (!parent || parent.kind !== 'assistant') return false;
  const toolUseIds = new Set<string>();
  for (const block of contentBlocks(parent)) {
    if (block.type === 'tool_use' && typeof block.id === 'string') toolUseIds.add(block.id);
  }
  if (!resultIds.every((id) => toolUseIds.has(id))) return false;
  const messageId = messageIdOf(parent);
  if (messageId === undefined) return false;
  return (tree.children.get(parentUuid) ?? []).some((childUuid) => {
    if (childUuid === uuid) return false;
    const sibling = tree.byUuid.get(childUuid);
    return sibling !== undefined && messageIdOf(sibling) === messageId;
  });
}

/**
 * The root of the parallel-result side branch a record belongs to, if any.
 * The branch is the result record plus the attachment-like records the CLI
 * writes beneath it (hook output), so the walk up only passes through those.
 */
function parallelResultRootOf(tree: TranscriptTree, uuid: string): string | undefined {
  const seen = new Set<string>();
  let current: string | undefined = uuid;
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    if (isParallelResultRoot(tree, current)) return current;
    const record = tree.byUuid.get(current);
    if (!record || !isAnnotation(record)) return undefined;
    current = effectiveParentUuid(record);
  }
  return undefined;
}

/**
 * The newest record in file order that is not on a parallel-result side branch.
 * Hook records for an early result can be written after the tool_use records of
 * calls still running, so the last line of the file is not always the head of
 * the conversation.
 */
function newestMainRecord(tree: TranscriptTree): string | undefined {
  const { lastRecordUuid } = tree;
  if (lastRecordUuid === undefined) return undefined;
  if (parallelResultRootOf(tree, lastRecordUuid) === undefined) return lastRecordUuid;
  const order = Array.from(tree.byUuid.keys());
  for (let i = order.length - 1; i >= 0; i--) {
    const uuid = order[i]!;
    if (parallelResultRootOf(tree, uuid) === undefined) return uuid;
  }
  return lastRecordUuid;
}

/**
 * Resolve the active leaf.
 *
 * The marker is written mid-turn and never rewritten as the turn continues, so
 * on a running session it names an ancestor of the newest record rather than
 * the leaf. Trusting it there drops every record the turn appended after it.
 * The marker only carries information the file order lacks when the newest
 * record sits on a different branch — a rewind or a fork — so it wins only
 * when it is off the path from the last record back to the root.
 *
 * A marker naming a parallel tool result is also off that path, but it is not
 * a rewind: its branch hangs off a record that is on the path. It is treated
 * like a marker on the path.
 */
export function activeLeaf(tree: TranscriptTree): string | undefined {
  const { markedLeaf } = tree;
  const newest = newestMainRecord(tree);
  if (markedLeaf === undefined || !tree.byUuid.has(markedLeaf)) return newest;
  if (newest === undefined) return markedLeaf;
  // Cycles (which should never occur) are guarded against, as in chainToRoot.
  const path = new Set<string>();
  let current: string | undefined = newest;
  while (current !== undefined && !path.has(current)) {
    if (current === markedLeaf) return newest;
    path.add(current);
    const record = tree.byUuid.get(current);
    if (!record) break;
    current = effectiveParentUuid(record);
  }
  const sideRoot = parallelResultRootOf(tree, markedLeaf);
  const sideParent = sideRoot === undefined ? undefined : tree.byUuid.get(sideRoot)?.line.parentUuid;
  if (typeof sideParent === 'string' && path.has(sideParent)) return newest;
  return markedLeaf;
}

/**
 * Walk from a leaf back to its root and return the chain in chronological
 * (root-first) order. Cycles (which should never occur) are guarded against.
 */
export function chainToRoot(tree: TranscriptTree, leafUuid: string): RecordLine[] {
  const chain: RecordLine[] = [];
  const seen = new Set<string>();
  let current: string | undefined = leafUuid;
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    const record = tree.byUuid.get(current);
    if (!record) break;
    chain.push(record);
    current = effectiveParentUuid(record);
  }
  chain.reverse();
  return chain;
}

/** A side-branch root and its attachment-like descendants, parents first. */
function sideBranch(tree: TranscriptTree, rootUuid: string, onChain: Set<string>): RecordLine[] {
  const out: RecordLine[] = [];
  const stack = [rootUuid];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const uuid = stack.pop()!;
    if (seen.has(uuid) || onChain.has(uuid)) continue;
    seen.add(uuid);
    const record = tree.byUuid.get(uuid);
    if (!record) continue;
    if (uuid !== rootUuid && !isAnnotation(record)) continue;
    out.push(record);
    const kids = tree.children.get(uuid) ?? [];
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!);
  }
  return out;
}

/**
 * Add the parallel-result side branches hanging off a parent chain.
 *
 * Each branch is placed after the last assistant record of the response it
 * answers, so every result follows its tool_use and the records of one
 * response stay contiguous. Branches of abandoned alternatives are not reached:
 * only children of records on the chain are considered.
 */
function withParallelResults(tree: TranscriptTree, chain: RecordLine[]): RecordLine[] {
  const onChain = new Set<string>();
  for (const record of chain) {
    if (typeof record.line.uuid === 'string') onChain.add(record.line.uuid);
  }
  const out: RecordLine[] = [];
  let pending: RecordLine[] = [];
  let pendingMessageId: string | undefined;
  for (const record of chain) {
    const messageId = messageIdOf(record);
    if (pending.length > 0 && (messageId === undefined || messageId !== pendingMessageId)) {
      out.push(...pending);
      pending = [];
    }
    out.push(record);
    const uuid = record.line.uuid;
    if (record.kind !== 'assistant' || typeof uuid !== 'string') continue;
    for (const childUuid of tree.children.get(uuid) ?? []) {
      if (onChain.has(childUuid) || !isParallelResultRoot(tree, childUuid)) continue;
      pending.push(...sideBranch(tree, childUuid, onChain));
      pendingMessageId = messageId;
    }
  }
  out.push(...pending);
  return out;
}

/** The active conversation path for rendering. */
export function activeChain(tree: TranscriptTree): RecordLine[] {
  const leaf = activeLeaf(tree);
  if (leaf === undefined) return [];
  return withParallelResults(tree, chainToRoot(tree, leaf));
}

/** Uuids that have more than one child — branch/fork points. */
export function forkPoints(tree: TranscriptTree): string[] {
  const out: string[] = [];
  for (const [parent, kids] of tree.children) {
    if (kids.length > 1) out.push(parent);
  }
  return out;
}
