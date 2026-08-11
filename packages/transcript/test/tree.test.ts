import { describe, expect, it } from 'vitest';

import { parseLines } from '../src/parser.js';
import { activeChain, activeLeaf, buildTree, forkPoints } from '../src/tree.js';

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
