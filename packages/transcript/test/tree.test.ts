import { describe, expect, it } from 'vitest';

import { parseLines } from '../src/parser.js';
import { reduceChain } from '../src/reduce.js';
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

// Parallel tool calls: the CLI writes each tool_use block of one API response as
// its own assistant record (same message.id), chained one after another, while
// each tool_result hangs off the assistant record that holds its tool_use.
function toolUse(uuid: string, parent: string, messageId: string, toolId: string) {
  return {
    type: 'assistant',
    uuid,
    parentUuid: parent,
    message: {
      role: 'assistant',
      id: messageId,
      content: [{ type: 'tool_use', id: toolId, name: 'Bash', input: {} }],
    },
  };
}

function toolResult(uuid: string, parent: string, toolId: string) {
  return {
    type: 'user',
    uuid,
    parentUuid: parent,
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolId, content: 'ok' }] },
  };
}

function hook(uuid: string, parent: string) {
  return { type: 'attachment', uuid, parentUuid: parent, attachment: { type: 'hook_success' } };
}

function parallelBatch(): object[] {
  return [
    { type: 'user', uuid: 'u1', parentUuid: null, message: { role: 'user', content: 'go' } },
    toolUse('a1', 'u1', 'm1', 't1'),
    toolUse('a2', 'a1', 'm1', 't2'),
    toolResult('r1', 'a1', 't1'),
    hook('h1', 'r1'),
    hook('h2', 'h1'),
    toolResult('r2', 'a2', 't2'),
    {
      type: 'assistant',
      uuid: 'a3',
      parentUuid: 'r2',
      message: { role: 'assistant', id: 'm2', content: [{ type: 'text', text: 'done' }] },
    },
    hook('h3', 'a3'),
  ];
}

const uuids = (chain: { line: { uuid?: unknown } }[]) => chain.map((r) => r.line.uuid);

describe('parallel tool results', () => {
  it('renders through the newest record when the marker names the first parallel result', () => {
    const tree = buildTree(
      parseLines(jsonl([...parallelBatch(), { type: 'last-prompt', leafUuid: 'r1', sessionId: 's' }])),
    );
    expect(tree.markedLeaf).toBe('r1');
    expect(activeLeaf(tree)).toBe('h3');
    expect(uuids(activeChain(tree))).toEqual(['u1', 'a1', 'a2', 'r1', 'h1', 'h2', 'r2', 'a3', 'h3']);
  });

  it('includes the other parallel results when the marker names the last result', () => {
    const tree = buildTree(
      parseLines(jsonl([...parallelBatch(), { type: 'last-prompt', leafUuid: 'r2', sessionId: 's' }])),
    );
    expect(activeLeaf(tree)).toBe('h3');
    expect(uuids(activeChain(tree))).toEqual(['u1', 'a1', 'a2', 'r1', 'h1', 'h2', 'r2', 'a3', 'h3']);
  });

  it('places every result after its tool_use', () => {
    const tree = buildTree(parseLines(jsonl(parallelBatch())));
    const order = uuids(activeChain(tree)) as string[];
    expect(order.indexOf('r1')).toBeGreaterThan(order.indexOf('a1'));
    expect(order.indexOf('r2')).toBeGreaterThan(order.indexOf('a2'));
  });

  it('keeps a mid-flight batch whose newest record is a side-result attachment', () => {
    // The second tool is still running: the file ends inside the first result's
    // hook records, and the call that has not returned yet stays on the chain.
    const lines = parallelBatch().slice(0, 6);
    const tree = buildTree(parseLines(jsonl([...lines, { type: 'last-prompt', leafUuid: 'r1', sessionId: 's' }])));
    expect(tree.lastRecordUuid).toBe('h2');
    expect(activeLeaf(tree)).toBe('h2');
    expect(uuids(activeChain(tree))).toEqual(['u1', 'a1', 'a2', 'r1', 'h1', 'h2']);
  });

  it('does not treat a single tool call result as a side branch', () => {
    const tree = buildTree(
      parseLines(
        jsonl([
          { type: 'user', uuid: 'u1', parentUuid: null },
          toolUse('a1', 'u1', 'm1', 't1'),
          toolResult('r1', 'a1', 't1'),
          { type: 'last-prompt', leafUuid: 'a1', sessionId: 's' },
        ]),
      ),
    );
    expect(uuids(activeChain(tree))).toEqual(['u1', 'a1', 'r1']);
  });

  it('keeps honoring a marker after a rewind even when abandoned branches had parallel calls', () => {
    const lines = [
      ...parallelBatch(),
      // Rewind to the first prompt: a new branch from u1.
      { type: 'user', uuid: 'u1b', parentUuid: 'u1', message: { role: 'user', content: 'again' } },
      {
        type: 'assistant',
        uuid: 'a1b',
        parentUuid: 'u1b',
        message: { role: 'assistant', id: 'm3', content: [{ type: 'text', text: 'new' }] },
      },
    ];
    const rewound = buildTree(parseLines(jsonl(lines)));
    expect(uuids(activeChain(rewound))).toEqual(['u1', 'u1b', 'a1b']);

    const marked = buildTree(
      parseLines(jsonl([...lines, { type: 'last-prompt', leafUuid: 'h3', sessionId: 's' }])),
    );
    expect(activeLeaf(marked)).toBe('h3');
    expect(uuids(activeChain(marked))).toEqual(['u1', 'a1', 'a2', 'r1', 'h1', 'h2', 'r2', 'a3', 'h3']);
  });

  it('does not pull results from an abandoned branch into the active chain', () => {
    const lines = [
      { type: 'user', uuid: 'u0', parentUuid: null, message: { role: 'user', content: 'start' } },
      ...parallelBatch().map((o) => (('parentUuid' in o && (o as { parentUuid: unknown }).parentUuid === null) ? { ...o, parentUuid: 'u0' } : o)),
      { type: 'user', uuid: 'u0b', parentUuid: 'u0', message: { role: 'user', content: 'retry' } },
      toolUse('b1', 'u0b', 'm9', 'x1'),
      toolUse('b2', 'b1', 'm9', 'x2'),
      toolResult('br1', 'b1', 'x1'),
      toolResult('br2', 'b2', 'x2'),
    ];
    const tree = buildTree(parseLines(jsonl(lines)));
    expect(uuids(activeChain(tree))).toEqual(['u0', 'u0b', 'b1', 'b2', 'br1', 'br2']);
  });

  it('crosses a compact boundary and still includes parallel results after it', () => {
    const lines = [
      { type: 'user', uuid: 'p1', parentUuid: null },
      { type: 'assistant', uuid: 'p2', parentUuid: 'p1' },
      {
        type: 'system',
        subtype: 'compact_boundary',
        uuid: 'cb',
        parentUuid: null,
        logicalParentUuid: 'p2',
      },
      {
        type: 'user',
        uuid: 'sum',
        parentUuid: 'cb',
        isCompactSummary: true,
        message: { role: 'user', content: 'summary' },
      },
      toolUse('a1', 'sum', 'm1', 't1'),
      toolUse('a2', 'a1', 'm1', 't2'),
      toolResult('r1', 'a1', 't1'),
      toolResult('r2', 'a2', 't2'),
      { type: 'last-prompt', leafUuid: 'r1', sessionId: 's' },
    ];
    const tree = buildTree(parseLines(jsonl(lines)));
    expect(uuids(activeChain(tree))).toEqual(['p1', 'p2', 'cb', 'sum', 'a1', 'a2', 'r1', 'r2']);
  });
});

function textReply(uuid: string, parent: string, messageId: string) {
  return {
    type: 'assistant',
    uuid,
    parentUuid: parent,
    message: { role: 'assistant', id: messageId, content: [{ type: 'text', text: 'done' }] },
  };
}

const prompt = { type: 'user', uuid: 'u1', parentUuid: null, message: { role: 'user', content: 'go' } };

describe('parallel tool results written in completion order', () => {
  // The CLI writes results as the tools finish and the conversation continues
  // from the one written last, which need not be the last tool call.

  it('keeps every call when the turn continues through the first result', () => {
    const tree = buildTree(
      parseLines(
        jsonl([
          prompt,
          toolUse('a1', 'u1', 'm1', 't1'),
          toolUse('a2', 'a1', 'm1', 't2'),
          hook('pre', 'a2'),
          toolResult('r2', 'a2', 't2'),
          hook('h2', 'r2'),
          toolResult('r1', 'a1', 't1'),
          hook('h1a', 'r1'),
          hook('h1b', 'h1a'),
          textReply('a3', 'h1b', 'm2'),
        ]),
      ),
    );
    expect(activeLeaf(tree)).toBe('a3');
    expect(uuids(activeChain(tree))).toEqual([
      'u1', 'a1', 'a2', 'r2', 'h2', 'r1', 'h1a', 'h1b', 'a3',
    ]);
    const tools = reduceChain(activeChain(tree)).filter((item) => item.kind === 'tool');
    expect(tools.map((t) => t.kind === 'tool' && t.status)).toEqual(['ok', 'ok']);
  });

  it('keeps a three-call batch that continues through the middle result', () => {
    const tree = buildTree(
      parseLines(
        jsonl([
          prompt,
          toolUse('a1', 'u1', 'm1', 't1'),
          toolUse('a2', 'a1', 'm1', 't2'),
          toolUse('a3', 'a2', 'm1', 't3'),
          toolResult('r3', 'a3', 't3'),
          toolResult('r1', 'a1', 't1'),
          toolResult('r2', 'a2', 't2'),
          textReply('a4', 'r2', 'm2'),
        ]),
      ),
    );
    expect(uuids(activeChain(tree))).toEqual(['u1', 'a1', 'a2', 'a3', 'r3', 'r1', 'r2', 'a4']);
  });

  it('finds results behind a hook hanging off a tool_use record', () => {
    const tree = buildTree(
      parseLines(
        jsonl([
          prompt,
          toolUse('a1', 'u1', 'm1', 't1'),
          toolUse('a2', 'a1', 'm1', 't2'),
          hook('pre', 'a2'),
          toolResult('r2', 'pre', 't2'),
          toolResult('r1', 'a1', 't1'),
          textReply('a3', 'r2', 'm2'),
        ]),
      ),
    );
    expect(uuids(activeChain(tree))).toEqual(['u1', 'a1', 'a2', 'pre', 'r2', 'r1', 'a3']);
  });

  it('ignores a hook hanging off the last tool_use record', () => {
    const tree = buildTree(
      parseLines(
        jsonl([
          prompt,
          toolUse('a1', 'u1', 'm1', 't1'),
          toolUse('a2', 'a1', 'm1', 't2'),
          hook('pre', 'a2'),
          toolResult('r2', 'a2', 't2'),
          toolResult('r1', 'a1', 't1'),
          textReply('a3', 'r1', 'm2'),
        ]),
      ),
    );
    expect(uuids(activeChain(tree))).toEqual(['u1', 'a1', 'a2', 'r2', 'r1', 'a3']);
  });

  it('keeps the unfinished call when an interrupt is parented on a non-last result', () => {
    const tree = buildTree(
      parseLines(
        jsonl([
          prompt,
          toolUse('a1', 'u1', 'm1', 't1'),
          toolUse('a2', 'a1', 'm1', 't2'),
          toolResult('r2', 'a2', 't2'),
          toolResult('r1', 'a1', 't1'),
          {
            type: 'user',
            uuid: 'int',
            parentUuid: 'r1',
            message: { role: 'user', content: [{ type: 'text', text: 'interrupted' }] },
          },
        ]),
      ),
    );
    expect(uuids(activeChain(tree))).toEqual(['u1', 'a1', 'a2', 'r2', 'r1', 'int']);
  });

  it('keeps the rest of the batch when an assistant record hangs off a non-last result', () => {
    const tree = buildTree(
      parseLines(
        jsonl([
          prompt,
          toolUse('a1', 'u1', 'm1', 't1'),
          toolUse('a2', 'a1', 'm1', 't2'),
          toolUse('a3', 'a2', 'm1', 't3'),
          toolResult('r2', 'a2', 't2'),
          toolResult('r3', 'a3', 't3'),
          toolResult('r1', 'a1', 't1'),
          textReply('a4', 'r1', 'm2'),
        ]),
      ),
    );
    expect(uuids(activeChain(tree))).toEqual(['u1', 'a1', 'a2', 'a3', 'r2', 'r3', 'r1', 'a4']);
  });

  it('keeps a later record of the response that hangs off the hook of an earlier result', () => {
    const tree = buildTree(
      parseLines(
        jsonl([
          prompt,
          toolUse('a1', 'u1', 'm1', 't1'),
          toolUse('a2', 'a1', 'm1', 't2'),
          toolResult('r1', 'a1', 't1'),
          hook('hk1', 'r1'),
          toolUse('a3', 'hk1', 'm1', 't3'),
          toolResult('r2', 'a2', 't2'),
          toolResult('r3', 'a3', 't3'),
          textReply('a4', 'r3', 'm2'),
        ]),
      ),
    );
    expect(uuids(activeChain(tree))).toEqual(['u1', 'a1', 'a2', 'a3', 'r1', 'hk1', 'r2', 'r3', 'a4']);
  });

  it('does not treat a marker on the hook of a non-continuation result as a rewind', () => {
    // The marker was written before the continuing result arrived.
    const tree = buildTree(
      parseLines(
        jsonl([
          prompt,
          toolUse('a1', 'u1', 'm1', 't1'),
          toolUse('a2', 'a1', 'm1', 't2'),
          toolResult('r2', 'a2', 't2'),
          hook('h2', 'r2'),
          { type: 'last-prompt', leafUuid: 'h2', sessionId: 's' },
          toolResult('r1', 'a1', 't1'),
          hook('h1', 'r1'),
          textReply('a3', 'h1', 'm2'),
        ]),
      ),
    );
    expect(tree.markedLeaf).toBe('h2');
    expect(activeLeaf(tree)).toBe('a3');
    expect(uuids(activeChain(tree))).toEqual(['u1', 'a1', 'a2', 'r2', 'h2', 'r1', 'h1', 'a3']);
  });

  it('does not treat a marker on a tool_use record of the batch as a rewind', () => {
    const tree = buildTree(
      parseLines(
        jsonl([
          prompt,
          toolUse('a1', 'u1', 'm1', 't1'),
          toolUse('a2', 'a1', 'm1', 't2'),
          { type: 'last-prompt', leafUuid: 'a2', sessionId: 's' },
          toolResult('r2', 'a2', 't2'),
          toolResult('r1', 'a1', 't1'),
          textReply('a3', 'r1', 'm2'),
        ]),
      ),
    );
    expect(activeLeaf(tree)).toBe('a3');
  });

  it('emits no record twice and keeps a rewound batch out of the new branch', () => {
    const tree = buildTree(
      parseLines(
        jsonl([
          prompt,
          toolUse('a1', 'u1', 'm1', 't1'),
          toolUse('a2', 'a1', 'm1', 't2'),
          toolResult('r2', 'a2', 't2'),
          toolResult('r1', 'a1', 't1'),
          { type: 'user', uuid: 'u1b', parentUuid: 'u1', message: { role: 'user', content: 'again' } },
          textReply('b1', 'u1b', 'm3'),
        ]),
      ),
    );
    const order = uuids(activeChain(tree));
    expect(order).toEqual(['u1', 'u1b', 'b1']);
    expect(new Set(order).size).toBe(order.length);
  });

  it('renders the whole abandoned batch when a rewind marker names one of its results', () => {
    const tree = buildTree(
      parseLines(
        jsonl([
          prompt,
          toolUse('a1', 'u1', 'm1', 't1'),
          toolUse('a2', 'a1', 'm1', 't2'),
          toolResult('r2', 'a2', 't2'),
          toolResult('r1', 'a1', 't1'),
          { type: 'last-prompt', leafUuid: 'r1', sessionId: 's' },
          { type: 'user', uuid: 'u1b', parentUuid: 'u1', message: { role: 'user', content: 'again' } },
          textReply('b1', 'u1b', 'm3'),
        ]),
      ),
    );
    expect(activeLeaf(tree)).toBe('r1');
    expect(uuids(activeChain(tree))).toEqual(['u1', 'a1', 'a2', 'r2', 'r1']);
  });
});

describe('parallel tool results through the reducer', () => {
  it('resolves every tool call and ends on the final answer after a cold load', () => {
    const tree = buildTree(
      parseLines(jsonl([...parallelBatch(), { type: 'last-prompt', leafUuid: 'r1', sessionId: 's' }])),
    );
    const items = reduceChain(activeChain(tree));
    const tools = items.filter((item) => item.kind === 'tool');
    expect(tools.map((t) => t.kind === 'tool' && t.status)).toEqual(['ok', 'ok']);
    expect(items[items.length - 1]?.kind).toBe('assistant-text');
  });
});
