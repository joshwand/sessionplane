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

function toolUseIdsOf(record: RecordLine): Set<string> {
  const ids = new Set<string>();
  if (record.kind !== 'assistant') return ids;
  for (const block of contentBlocks(record)) {
    if (block.type === 'tool_use' && typeof block.id === 'string') ids.add(block.id);
  }
  return ids;
}

function toolResultIdsOf(record: RecordLine): string[] {
  const ids: string[] = [];
  if (record.kind !== 'user') return ids;
  for (const block of contentBlocks(record)) {
    if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
      ids.push(block.tool_use_id);
    }
  }
  return ids;
}

/**
 * Whether a record is a tool_result answering tool_use blocks held by its own
 * parent assistant record. Such a record is a reply to that call, not a turn
 * of its own.
 */
function isResultOfParent(tree: TranscriptTree, record: RecordLine): boolean {
  const resultIds = toolResultIdsOf(record);
  if (resultIds.length === 0) return false;
  const parentUuid = record.line.parentUuid;
  if (typeof parentUuid !== 'string') return false;
  const parent = tree.byUuid.get(parentUuid);
  if (!parent || parent.kind !== 'assistant') return false;
  const toolUseIds = toolUseIdsOf(parent);
  return resultIds.every((id) => toolUseIds.has(id));
}

/** Assistant uuids by `message.id`, in file order. Built once per tree. */
const messageIndexes = new WeakMap<TranscriptTree, Map<string, string[]>>();

function messageIndex(tree: TranscriptTree): Map<string, string[]> {
  let index = messageIndexes.get(tree);
  if (index === undefined) {
    index = new Map();
    for (const [uuid, record] of tree.byUuid) {
      const messageId = messageIdOf(record);
      if (messageId === undefined) continue;
      const list = index.get(messageId);
      if (list) list.push(uuid);
      else index.set(messageId, [uuid]);
    }
    messageIndexes.set(tree, index);
  }
  return index;
}

/** Whether `uuid` is `ancestor` or sits beneath it. Cycles are guarded against. */
function isSelfOrDescendant(tree: TranscriptTree, uuid: string, ancestor: string): boolean {
  const seen = new Set<string>();
  let current: string | undefined = uuid;
  while (current !== undefined && !seen.has(current)) {
    if (current === ancestor) return true;
    seen.add(current);
    const record = tree.byUuid.get(current);
    if (!record) return false;
    current = effectiveParentUuid(record);
  }
  return false;
}

/**
 * The assistant records of one API response, in file order.
 *
 * One response with several tool calls is written as one assistant record per
 * content block, sharing `message.id`, while each tool_result hangs off the
 * record holding its own tool_use. The CLI writes results in completion order
 * and the conversation continues from the one written last, so the parent
 * chain can pass through any result and skip the other records of the
 * response; a later record of the response can even hang off the hook of an
 * earlier result. Treating the run as one unit is what keeps those calls on
 * the chain.
 *
 * The run is the records sharing the message id that sit at or beneath its
 * first record on the path from `uuid` to the root (or beneath `head`, when
 * the caller already knows the first record). Records of the same id on a
 * branch the path does not pass through are not part of it.
 */
function responseRun(tree: TranscriptTree, uuid: string, head?: string): string[] {
  const start = tree.byUuid.get(uuid);
  const messageId = start === undefined ? undefined : messageIdOf(start);
  if (messageId === undefined) return [uuid];
  const candidates = messageIndex(tree).get(messageId) ?? [uuid];
  if (candidates.length <= 1) return [uuid];
  let first = head ?? uuid;
  if (head === undefined) {
    const seen = new Set<string>();
    let current: string | undefined = uuid;
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      const record = tree.byUuid.get(current);
      if (!record) break;
      if (messageIdOf(record) === messageId) first = current;
      current = effectiveParentUuid(record);
    }
  }
  return candidates.filter((candidate) => isSelfOrDescendant(tree, candidate, first));
}

/**
 * The assistant record a marker's branch hangs off when that branch is part of
 * a tool batch: the record itself, a hook beneath it, or a tool_result for it
 * (with hooks beneath that). Undefined for anything else.
 */
function batchMemberOf(tree: TranscriptTree, uuid: string): string | undefined {
  const seen = new Set<string>();
  let current: string | undefined = uuid;
  let passedResult = false;
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    const record = tree.byUuid.get(current);
    if (!record) return undefined;
    if (record.kind === 'assistant') return current;
    if (!isAnnotation(record)) {
      if (passedResult || !isResultOfParent(tree, record)) return undefined;
      passedResult = true;
    }
    current = effectiveParentUuid(record);
  }
  return undefined;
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
 * A marker inside a tool batch (an assistant record of one response, or a
 * result or hook beneath it) is also off that path when the conversation
 * continued through a different result, but it is not a rewind: the batch
 * touches the path. It is treated like a marker on the path.
 */
export function activeLeaf(tree: TranscriptTree): string | undefined {
  const { markedLeaf, lastRecordUuid } = tree;
  if (markedLeaf === undefined || !tree.byUuid.has(markedLeaf)) return lastRecordUuid;
  if (lastRecordUuid === undefined) return markedLeaf;
  // Cycles (which should never occur) are guarded against, as in chainToRoot.
  const path = new Set<string>();
  let current: string | undefined = lastRecordUuid;
  while (current !== undefined && !path.has(current)) {
    if (current === markedLeaf) return lastRecordUuid;
    path.add(current);
    const record = tree.byUuid.get(current);
    if (!record) break;
    current = effectiveParentUuid(record);
  }
  const member = batchMemberOf(tree, markedLeaf);
  if (member !== undefined && responseRun(tree, member).some((uuid) => path.has(uuid))) {
    return lastRecordUuid;
  }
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

/**
 * Tool_result records answering the tool calls of a response, with the hook
 * records beneath them. The search passes through hooks hanging off the
 * response's assistant records, so a PreToolUse-style hook in between does not
 * hide a result.
 */
function batchResultRoots(tree: TranscriptTree, run: string[]): string[] {
  const roots: string[] = [];
  const seen = new Set<string>();
  for (const memberUuid of run) {
    const member = tree.byUuid.get(memberUuid);
    if (!member) continue;
    const stack = [...(tree.children.get(memberUuid) ?? [])].reverse();
    while (stack.length > 0) {
      const uuid = stack.pop()!;
      if (seen.has(uuid)) continue;
      seen.add(uuid);
      const record = tree.byUuid.get(uuid);
      if (!record) continue;
      if (isAnnotation(record)) {
        stack.push(...[...(tree.children.get(uuid) ?? [])].reverse());
        continue;
      }
      const toolUseIds = toolUseIdsOf(member);
      const resultIds = toolResultIdsOf(record);
      if (resultIds.length > 0 && resultIds.every((id) => toolUseIds.has(id))) roots.push(uuid);
    }
  }
  return roots;
}

/** Hook records between a result and the assistant record it answers, parents first. */
function hooksAbove(tree: TranscriptTree, rootUuid: string): RecordLine[] {
  const out: RecordLine[] = [];
  const seen = new Set<string>([rootUuid]);
  const root = tree.byUuid.get(rootUuid);
  let current = root === undefined ? undefined : effectiveParentUuid(root);
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    const record = tree.byUuid.get(current);
    if (!record || !isAnnotation(record)) break;
    out.push(record);
    current = effectiveParentUuid(record);
  }
  return out.reverse();
}

/** A result record and the hook records beneath it, parents first. */
function resultBranch(tree: TranscriptTree, rootUuid: string): RecordLine[] {
  const out: RecordLine[] = [];
  const stack = [rootUuid];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const uuid = stack.pop()!;
    if (seen.has(uuid)) continue;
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
 * Expand a parent chain so tool batches are whole.
 *
 * When the chain reaches an assistant record, the whole response is emitted at
 * once: every assistant record of the run in order, then every result for its
 * calls (with their hooks) in file order, then the chain carries on. Every
 * result therefore follows its tool_use and no call of a reached response is
 * lost, whichever result the conversation continued through. A result off the
 * chain is taken only when no chain result answers the same call, and only
 * children of records on the chain are considered, so abandoned rewind and
 * fork branches stay out. No record is emitted twice.
 */
function withBatches(tree: TranscriptTree, chain: RecordLine[]): RecordLine[] {
  const onChain = new Set<string>();
  const answeredOnChain = new Set<string>();
  for (const record of chain) {
    if (typeof record.line.uuid === 'string') onChain.add(record.line.uuid);
    for (const id of toolResultIdsOf(record)) answeredOnChain.add(id);
  }
  let fileOrder: Map<string, number> | undefined;
  const order = (uuid: string): number => {
    if (fileOrder === undefined) {
      fileOrder = new Map();
      let i = 0;
      for (const key of tree.byUuid.keys()) fileOrder.set(key, i++);
    }
    return fileOrder.get(uuid) ?? 0;
  };

  const out: RecordLine[] = [];
  const emitted = new Set<string>();
  const emit = (record: RecordLine): void => {
    const uuid = record.line.uuid;
    if (typeof uuid !== 'string' || emitted.has(uuid)) return;
    emitted.add(uuid);
    out.push(record);
  };

  for (const record of chain) {
    const uuid = record.line.uuid;
    if (typeof uuid !== 'string' || emitted.has(uuid)) continue;
    if (record.kind !== 'assistant') {
      emit(record);
      continue;
    }
    const run = responseRun(tree, uuid, uuid);
    for (const memberUuid of run) {
      const member = tree.byUuid.get(memberUuid);
      if (member !== undefined) emit(member);
    }
    const claimed = new Set<string>();
    const roots = batchResultRoots(tree, run)
      .sort((a, b) => order(a) - order(b))
      .filter((rootUuid) => {
        const ids = toolResultIdsOf(tree.byUuid.get(rootUuid)!);
        if (!onChain.has(rootUuid)) {
          if (ids.some((id) => answeredOnChain.has(id) || claimed.has(id))) return false;
        }
        for (const id of ids) claimed.add(id);
        return true;
      });
    for (const rootUuid of roots) {
      for (const hookRecord of hooksAbove(tree, rootUuid)) emit(hookRecord);
      for (const branchRecord of resultBranch(tree, rootUuid)) emit(branchRecord);
    }
  }
  return out;
}

/** The active conversation path for rendering. */
export function activeChain(tree: TranscriptTree): RecordLine[] {
  const leaf = activeLeaf(tree);
  if (leaf === undefined) return [];
  return withBatches(tree, chainToRoot(tree, leaf));
}

/** Uuids that have more than one child — branch/fork points. */
export function forkPoints(tree: TranscriptTree): string[] {
  const out: string[] = [];
  for (const [parent, kids] of tree.children) {
    if (kids.length > 1) out.push(parent);
  }
  return out;
}
