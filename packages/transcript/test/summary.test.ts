import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { ChatItem } from '@sessionplane/protocol';
import { formatChainSummary, formatDuration } from '@sessionplane/protocol';

import { summarizeChain } from '../src/summary.js';
import { loadSessionItems } from '../src/session.js';

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

function tool(
  id: string,
  name: string,
  overrides: Partial<Extract<ChatItem, { kind: 'tool' }>> = {},
): ChatItem {
  return { kind: 'tool', id, name, input: {}, status: 'ok', ...overrides };
}

describe('summarizeChain', () => {
  it('counts tool calls as steps and ignores text and thinking', () => {
    const summary = summarizeChain([
      { kind: 'assistant-text', id: 'a', text: 'working on it' },
      { kind: 'thinking', id: 'b', text: 'hmm' },
      tool('t1', 'Grep'),
      tool('t2', 'Read'),
      { kind: 'user', id: 'u', text: 'go on' },
    ]);
    expect(summary.stepCount).toBe(2);
    expect(summary.toolNames).toEqual(['Grep', 'Read']);
  });

  it('lists distinct tool names in first-use order', () => {
    const summary = summarizeChain([
      tool('t1', 'Grep'),
      tool('t2', 'Read'),
      tool('t3', 'Grep'),
      tool('t4', 'Bash'),
      tool('t5', 'Read'),
    ]);
    expect(summary.stepCount).toBe(5);
    expect(summary.toolNames).toEqual(['Grep', 'Read', 'Bash']);
  });

  it('measures elapsed from first to last timestamped item', () => {
    const summary = summarizeChain([
      tool('t1', 'Grep', { timestamp: '2026-08-13T00:00:00.000Z' }),
      tool('t2', 'Read', { timestamp: '2026-08-13T00:00:14.000Z' }),
    ]);
    expect(summary.elapsedMs).toBe(14_000);
  });

  it('measures a tool to when it returned, not to when it was called', () => {
    const summary = summarizeChain([
      tool('t1', 'Bash', {
        timestamp: '2026-08-13T00:00:00.000Z',
        completedAt: '2026-08-13T00:00:30.000Z',
      }),
    ]);
    expect(summary.elapsedMs).toBe(30_000);
  });

  it('measures a nested subagent to the end of its own work, not to its spawn', () => {
    // A subagent item carries only the time the Task call was made; what the
    // subagent then did is in its own records, and a chain that ends in one
    // would otherwise stop measuring the moment it was launched.
    const summary = summarizeChain([
      tool('t1', 'Grep', { timestamp: '2026-08-13T00:00:00.000Z' }),
      {
        kind: 'subagent',
        id: 's1',
        agentType: 'Explore',
        description: 'look around',
        status: 'ok',
        timestamp: '2026-08-13T00:00:05.000Z',
        items: [
          tool('n1', 'Read', {
            timestamp: '2026-08-13T00:00:06.000Z',
            completedAt: '2026-08-13T00:02:00.000Z',
          }),
        ],
      },
    ]);
    expect(summary.elapsedMs).toBe(120_000);
  });

  it('reports no elapsed when fewer than two items carry a timestamp', () => {
    const only = summarizeChain([tool('t1', 'Grep', { timestamp: '2026-08-13T00:00:00.000Z' })]);
    expect(only.elapsedMs).toBeUndefined();
    const none = summarizeChain([tool('t1', 'Grep'), tool('t2', 'Read')]);
    expect(none.elapsedMs).toBeUndefined();
  });

  it('reports when the chain began, alongside how long it ran', () => {
    const summary = summarizeChain([
      tool('t1', 'Grep', { timestamp: '2026-08-13T00:00:02.000Z' }),
      tool('t2', 'Read', { timestamp: '2026-08-13T00:00:16.000Z' }),
    ]);
    expect(summary.startedAt).toBe('2026-08-13T00:00:02.000Z');
    expect(summary.elapsedMs).toBe(14_000);
    expect(summarizeChain([tool('t1', 'Grep')]).startedAt).toBeUndefined();
  });

  it('measures from a supplied start the items are too late to show', () => {
    // What a tail-bounded sidecar read hands over: the window opens well after
    // the conversation did, so the records alone understate its whole life.
    const window = [
      tool('t1', 'Grep', { timestamp: '2026-08-13T01:30:00.000Z' }),
      tool('t2', 'Read', { timestamp: '2026-08-13T02:00:00.000Z' }),
    ];
    expect(summarizeChain(window).elapsedMs).toBe(30 * 60_000);
    const whole = summarizeChain(window, { startedAt: '2026-08-13T00:00:00.000Z' });
    expect(whole.startedAt).toBe('2026-08-13T00:00:00.000Z');
    expect(whole.elapsedMs).toBe(2 * 60 * 60_000);
  });

  it('gives a one-record window a duration once its real start is known', () => {
    const one = [tool('t1', 'Grep', { timestamp: '2026-08-13T00:05:00.000Z' })];
    expect(summarizeChain(one).elapsedMs).toBeUndefined();
    expect(summarizeChain(one, { startedAt: '2026-08-13T00:00:00.000Z' }).elapsedMs).toBe(300_000);
  });

  it('does not let a start that restates the first record invent a duration', () => {
    // A sidecar read whole reports its first record as the start. Counting it
    // twice would measure that record against itself and call it 0ms, where
    // the chain in fact has no duration to report.
    const at = '2026-08-13T00:00:00.000Z';
    const summary = summarizeChain([tool('t1', 'Grep', { timestamp: at })], { startedAt: at });
    expect(summary.startedAt).toBe(at);
    expect(summary.elapsedMs).toBeUndefined();
  });

  it('ignores a start later than the records, and an unparseable one', () => {
    const items = [
      tool('t1', 'Grep', { timestamp: '2026-08-13T00:00:00.000Z' }),
      tool('t2', 'Read', { timestamp: '2026-08-13T00:00:10.000Z' }),
    ];
    const late = summarizeChain(items, { startedAt: '2026-08-13T00:00:05.000Z' });
    expect(late.startedAt).toBe('2026-08-13T00:00:00.000Z');
    expect(late.elapsedMs).toBe(10_000);
    const junk = summarizeChain(items, { startedAt: 'not a time' });
    expect(junk.startedAt).toBe('2026-08-13T00:00:00.000Z');
    expect(junk.elapsedMs).toBe(10_000);
  });

  it('takes the span between extremes, not between the first and last item', () => {
    // Out-of-order timestamps must not produce a negative duration.
    const summary = summarizeChain([
      tool('t1', 'Grep', { timestamp: '2026-08-13T00:00:10.000Z' }),
      tool('t2', 'Read', { timestamp: '2026-08-13T00:00:02.000Z' }),
      tool('t3', 'Bash', { timestamp: '2026-08-13T00:00:06.000Z' }),
    ]);
    expect(summary.elapsedMs).toBe(8_000);
  });

  it('counts distinct files touched and omits the field when none were', () => {
    const touched = summarizeChain([
      tool('t1', 'Edit', { file: { filePath: '/a.ts' } }),
      tool('t2', 'Edit', { file: { filePath: '/a.ts' } }),
      tool('t3', 'Write', { file: { filePath: '/b.ts' } }),
    ]);
    expect(touched.filesTouched).toBe(2);
    expect(summarizeChain([tool('t1', 'Grep')]).filesTouched).toBeUndefined();
  });

  it('rolls an error anywhere in the chain up to the whole chain', () => {
    const summary = summarizeChain([
      tool('t1', 'Grep'),
      tool('t2', 'Bash', { status: 'error' }),
      tool('t3', 'Read', { status: 'pending' }),
    ]);
    expect(summary.status).toBe('error');
  });

  it('reports pending when nothing errored but something has not returned', () => {
    expect(summarizeChain([tool('t1', 'Grep'), tool('t2', 'Read', { status: 'pending' })]).status).toBe(
      'pending',
    );
  });

  it('reports ok for an empty chain rather than pending', () => {
    const summary = summarizeChain([]);
    expect(summary).toEqual({ stepCount: 0, toolNames: [], status: 'ok' });
  });

  it('counts a nested subagent as a step and names it by agent type', () => {
    const summary = summarizeChain([
      tool('t1', 'Grep'),
      {
        kind: 'subagent',
        id: 's1',
        agentType: 'Explore',
        description: 'look around',
        status: 'ok',
        items: [],
      },
    ]);
    expect(summary.stepCount).toBe(2);
    expect(summary.toolNames).toEqual(['Grep', 'Explore']);
  });
});

describe('formatChainSummary', () => {
  it('renders the metrics tail of a collapsed row', () => {
    const text = formatChainSummary({
      stepCount: 11,
      toolNames: ['grep', 'read', 'bash'],
      elapsedMs: 14_000,
      status: 'ok',
    });
    expect(text).toBe('11 steps · 14s · grep, read, bash');
  });

  it('singularizes one step', () => {
    expect(formatChainSummary({ stepCount: 1, toolNames: ['read'], status: 'ok' })).toBe(
      '1 step · read',
    );
  });

  it('counts the tool names it did not list', () => {
    const text = formatChainSummary(
      { stepCount: 6, toolNames: ['a', 'b', 'c', 'd', 'e', 'f'], status: 'ok' },
      { maxToolNames: 3 },
    );
    expect(text).toBe('6 steps · a, b, c +3');
  });

  it('renders nothing for a summary with nothing to report', () => {
    expect(formatChainSummary({ stepCount: 0, toolNames: [], status: 'ok' })).toBe('');
  });
});

describe('formatDuration', () => {
  it('scales the unit with the magnitude', () => {
    expect(formatDuration(800)).toBe('800ms');
    expect(formatDuration(14_000)).toBe('14s');
    expect(formatDuration(185_000)).toBe('3m 5s');
    expect(formatDuration(180_000)).toBe('3m');
    expect(formatDuration(4_320_000)).toBe('1h 12m');
    expect(formatDuration(3_600_000)).toBe('1h');
  });

  it('renders nothing for a nonsensical duration', () => {
    expect(formatDuration(-1)).toBe('');
    expect(formatDuration(Number.NaN)).toBe('');
  });
});

describe('summaries over the real subagent fixture', () => {
  it('attaches a summary to every stitched subagent item', async () => {
    // forked.jsonl is the fixture whose Agent calls are in the main
    // transcript, so its sidecars actually stitch into subagent items.
    const items = await loadSessionItems(join(fixturesDir, 'forked.jsonl'));
    const subagents = items.filter((i) => i.kind === 'subagent');
    expect(subagents.length).toBeGreaterThan(0);
    for (const item of subagents) {
      if (item.kind !== 'subagent') continue;
      expect(item.summary).toBeDefined();
      expect(item.summary?.stepCount).toBe(
        item.items.filter((i) => i.kind === 'tool' || i.kind === 'subagent').length,
      );
    }
  });
});
