import { describe, expect, it } from 'vitest';

import { parseLines } from '../src/parser.js';
import { activeChain, activeLeaf, buildTree, chainToRoot, forkPoints } from '../src/tree.js';

function jsonl(objects: object[]): string {
  return objects.map((o) => JSON.stringify(o)).join('\n');
}

describe('buildTree / activeChain', () => {
  it('builds a linear chain in order', () => {
    const lines = parseLines(
      jsonl([
        { type: 'user', uuid: 'u1', parentUuid: null },
        { type: 'assistant', uuid: 'a1', parentUuid: 'u1' },
        { type: 'user', uuid: 'u2', parentUuid: 'a1' },
        { type: 'assistant', uuid: 'a2', parentUuid: 'u2' },
      ]),
    );
    const tree = buildTree(lines);
    expect(tree.roots).toEqual(['u1']);
    const chain = activeChain(tree);
    expect(chain.map((r) => r.line.uuid)).toEqual(['u1', 'a1', 'u2', 'a2']);
  });

  it('resolves branches: last record wins without a marker', () => {
    const lines = parseLines(
      jsonl([
        { type: 'user', uuid: 'u1', parentUuid: null },
        { type: 'assistant', uuid: 'a1', parentUuid: 'u1' },
        // Rewind: two children of a1.
        { type: 'user', uuid: 'u2-old', parentUuid: 'a1' },
        { type: 'user', uuid: 'u2-new', parentUuid: 'a1' },
        { type: 'assistant', uuid: 'a2', parentUuid: 'u2-new' },
      ]),
    );
    const tree = buildTree(lines);
    expect(forkPoints(tree)).toEqual(['a1']);
    expect(activeChain(tree).map((r) => r.line.uuid)).toEqual(['u1', 'a1', 'u2-new', 'a2']);
  });

  it('prefers the last-prompt marker leaf when present', () => {
    const lines = parseLines(
      jsonl([
        { type: 'user', uuid: 'u1', parentUuid: null },
        { type: 'assistant', uuid: 'a1', parentUuid: 'u1' },
        { type: 'user', uuid: 'u2a', parentUuid: 'a1' },
        { type: 'assistant', uuid: 'a2a', parentUuid: 'u2a' },
        { type: 'user', uuid: 'u2b', parentUuid: 'a1' },
        { type: 'last-prompt', leafUuid: 'a2a', sessionId: 's' },
      ]),
    );
    const tree = buildTree(lines);
    expect(activeLeaf(tree)).toBe('a2a');
    expect(activeChain(tree).map((r) => r.line.uuid)).toEqual(['u1', 'a1', 'u2a', 'a2a']);
  });

  it('ignores a stale marker naming an ancestor of the last record', () => {
    // The CLI writes the marker mid-turn and never rewrites it, so the records
    // the turn appends afterwards must stay on the active chain.
    const lines = parseLines(
      jsonl([
        { type: 'user', uuid: 'u1', parentUuid: null },
        { type: 'assistant', uuid: 'a1', parentUuid: 'u1' },
        { type: 'last-prompt', leafUuid: 'a1', sessionId: 's' },
        { type: 'user', uuid: 'u2', parentUuid: 'a1' },
        { type: 'assistant', uuid: 'a2', parentUuid: 'u2' },
      ]),
    );
    const tree = buildTree(lines);
    expect(tree.markedLeaf).toBe('a1');
    expect(activeLeaf(tree)).toBe('a2');
    expect(activeChain(tree).map((r) => r.line.uuid)).toEqual(['u1', 'a1', 'u2', 'a2']);
  });

  it('keeps the marker when the last record is on another branch', () => {
    const lines = parseLines(
      jsonl([
        { type: 'user', uuid: 'u1', parentUuid: null },
        { type: 'assistant', uuid: 'a1', parentUuid: 'u1' },
        { type: 'user', uuid: 'u2a', parentUuid: 'a1' },
        { type: 'assistant', uuid: 'a2a', parentUuid: 'u2a' },
        { type: 'last-prompt', leafUuid: 'a2a', sessionId: 's' },
        // Rewind to a1: the newest record in file order is off the marked chain.
        { type: 'user', uuid: 'u2b', parentUuid: 'a1' },
      ]),
    );
    const tree = buildTree(lines);
    expect(activeLeaf(tree)).toBe('a2a');
    expect(activeChain(tree).map((r) => r.line.uuid)).toEqual(['u1', 'a1', 'u2a', 'a2a']);
  });

  it('ignores a marker leaf that is missing from the tree', () => {
    const lines = parseLines(
      jsonl([
        { type: 'user', uuid: 'u1', parentUuid: null },
        { type: 'last-prompt', leafUuid: 'nonexistent', sessionId: 's' },
      ]),
    );
    const tree = buildTree(lines);
    expect(activeLeaf(tree)).toBe('u1');
  });

  it('dedupes repeated uuids from forked transcripts', () => {
    const lines = parseLines(
      jsonl([
        { type: 'user', uuid: 'u1', parentUuid: null, sessionId: 'parent' },
        { type: 'user', uuid: 'u1', parentUuid: null, sessionId: 'fork' },
        { type: 'assistant', uuid: 'a1', parentUuid: 'u1' },
      ]),
    );
    const tree = buildTree(lines);
    expect(tree.roots).toEqual(['u1']);
    expect(tree.byUuid.size).toBe(2);
  });

  it('crosses a compact boundary via logicalParentUuid', () => {
    const lines = parseLines(
      jsonl([
        { type: 'user', uuid: 'u1', parentUuid: null },
        { type: 'assistant', uuid: 'a1', parentUuid: 'u1' },
        {
          type: 'system',
          subtype: 'compact_boundary',
          uuid: 'cb',
          parentUuid: null,
          logicalParentUuid: 'a1',
          content: 'Conversation compacted',
        },
        {
          type: 'user',
          uuid: 'sum',
          parentUuid: 'cb',
          isCompactSummary: true,
          message: { role: 'user', content: 'summary' },
        },
        { type: 'user', uuid: 'u2', parentUuid: 'sum' },
        { type: 'assistant', uuid: 'a2', parentUuid: 'u2' },
      ]),
    );
    const tree = buildTree(lines);
    // The boundary hangs off the pre-compaction leaf, so it is not a second root.
    expect(tree.roots).toEqual(['u1']);
    expect(tree.children.get('a1')).toEqual(['cb']);
    expect(chainToRoot(tree, 'a2').map((r) => r.line.uuid)).toEqual([
      'u1',
      'a1',
      'cb',
      'sum',
      'u2',
      'a2',
    ]);
  });

  it('returns the partial chain when the boundary names a uuid absent from the file', () => {
    // A transcript that starts mid-history: the pre-compaction leaf lives in an
    // older file, so the walk has nowhere to go past the boundary.
    const lines = parseLines(
      jsonl([
        {
          type: 'system',
          subtype: 'compact_boundary',
          uuid: 'cb',
          parentUuid: null,
          logicalParentUuid: 'gone',
        },
        {
          type: 'user',
          uuid: 'sum',
          parentUuid: 'cb',
          isCompactSummary: true,
          message: { role: 'user', content: 'summary' },
        },
        { type: 'assistant', uuid: 'a1', parentUuid: 'sum' },
      ]),
    );
    const tree = buildTree(lines);
    // Nothing in the file names no parent at all, so there is no root to list.
    expect(tree.roots).toEqual([]);
    expect(activeChain(tree).map((r) => r.line.uuid)).toEqual(['cb', 'sum', 'a1']);
  });

  it('composes the stale-marker rule with a compact boundary', () => {
    // The marker still names the pre-compaction leaf; the walk back from the
    // last record has to cross the boundary to discover that.
    const lines = parseLines(
      jsonl([
        { type: 'user', uuid: 'u1', parentUuid: null },
        { type: 'assistant', uuid: 'a1', parentUuid: 'u1' },
        { type: 'last-prompt', leafUuid: 'a1', sessionId: 's' },
        {
          type: 'system',
          subtype: 'compact_boundary',
          uuid: 'cb',
          parentUuid: null,
          logicalParentUuid: 'a1',
        },
        {
          type: 'user',
          uuid: 'sum',
          parentUuid: 'cb',
          isCompactSummary: true,
          message: { role: 'user', content: 'summary' },
        },
        { type: 'assistant', uuid: 'a2', parentUuid: 'sum' },
      ]),
    );
    const tree = buildTree(lines);
    expect(tree.markedLeaf).toBe('a1');
    expect(activeLeaf(tree)).toBe('a2');
    expect(activeChain(tree).map((r) => r.line.uuid)).toEqual(['u1', 'a1', 'cb', 'sum', 'a2']);
  });

  it('keeps the marker when the last record is on a separate root', () => {
    const lines = parseLines(
      jsonl([
        { type: 'user', uuid: 'r1', parentUuid: null },
        { type: 'assistant', uuid: 'r1a', parentUuid: 'r1' },
        { type: 'last-prompt', leafUuid: 'r1a', sessionId: 's' },
        { type: 'user', uuid: 'r2', parentUuid: null },
      ]),
    );
    const tree = buildTree(lines);
    expect(tree.lastRecordUuid).toBe('r2');
    expect(activeLeaf(tree)).toBe('r1a');
  });

  it('resolves the leaf without hanging on a self-parenting last record', () => {
    const lines = parseLines(
      jsonl([
        { type: 'user', uuid: 'u1', parentUuid: null },
        { type: 'user', uuid: 'loop', parentUuid: 'loop' },
        { type: 'last-prompt', leafUuid: 'u1', sessionId: 's' },
      ]),
    );
    const tree = buildTree(lines);
    expect(activeLeaf(tree)).toBe('u1');
  });

  it('resolves the leaf without hanging when a cycle excludes the marked leaf', () => {
    const lines = parseLines(
      jsonl([
        { type: 'user', uuid: 'u1', parentUuid: null },
        { type: 'user', uuid: 'x', parentUuid: 'y' },
        { type: 'user', uuid: 'y', parentUuid: 'x' },
        { type: 'last-prompt', leafUuid: 'u1', sessionId: 's' },
      ]),
    );
    const tree = buildTree(lines);
    expect(tree.lastRecordUuid).toBe('y');
    // The walk up from 'y' never reaches 'u1', so the marker stands.
    expect(activeLeaf(tree)).toBe('u1');
  });

  it('resolves the leaf without hanging when a cycle passes through the marked leaf', () => {
    const lines = parseLines(
      jsonl([
        { type: 'user', uuid: 'x', parentUuid: 'y' },
        { type: 'user', uuid: 'y', parentUuid: 'x' },
        { type: 'last-prompt', leafUuid: 'x', sessionId: 's' },
      ]),
    );
    const tree = buildTree(lines);
    expect(activeLeaf(tree)).toBe('y');
  });

  it('survives a parent cycle without hanging', () => {
    const lines = parseLines(
      jsonl([
        { type: 'user', uuid: 'x', parentUuid: 'y' },
        { type: 'user', uuid: 'y', parentUuid: 'x' },
      ]),
    );
    const tree = buildTree(lines);
    expect(() => activeChain(tree)).not.toThrow();
  });
});
