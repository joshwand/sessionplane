// The uuid/parentUuid chain in a transcript forms a tree: rewinds and branch
// edits create multiple children under one parent. Rendering "the" conversation
// means picking the active leaf and walking back to the root.

import type { ParsedLine } from './parser.js';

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

/**
 * Resolve the active leaf.
 *
 * The marker is written mid-turn and never rewritten as the turn continues, so
 * on a running session it names an ancestor of the newest record rather than
 * the leaf. Trusting it there drops every record the turn appended after it.
 * The marker only carries information the file order lacks when the newest
 * record sits on a different branch — a rewind or a fork — so it wins only
 * when it is off the path from the last record back to the root.
 */
export function activeLeaf(tree: TranscriptTree): string | undefined {
  const { markedLeaf, lastRecordUuid } = tree;
  if (markedLeaf === undefined || !tree.byUuid.has(markedLeaf)) return lastRecordUuid;
  if (lastRecordUuid === undefined) return markedLeaf;
  // Cycles (which should never occur) are guarded against, as in chainToRoot.
  const seen = new Set<string>();
  let current: string | undefined = lastRecordUuid;
  while (current !== undefined && !seen.has(current)) {
    if (current === markedLeaf) return lastRecordUuid;
    seen.add(current);
    const record = tree.byUuid.get(current);
    if (!record) break;
    current = effectiveParentUuid(record);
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

/** The active conversation path for rendering. */
export function activeChain(tree: TranscriptTree): RecordLine[] {
  const leaf = activeLeaf(tree);
  if (leaf === undefined) return [];
  return chainToRoot(tree, leaf);
}

/** Uuids that have more than one child — branch/fork points. */
export function forkPoints(tree: TranscriptTree): string[] {
  const out: string[] = [];
  for (const [parent, kids] of tree.children) {
    if (kids.length > 1) out.push(parent);
  }
  return out;
}
