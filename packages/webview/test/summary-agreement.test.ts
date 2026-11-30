// The webview rolls a locally grouped run of tool calls up itself, because
// that fold is a grouping this view invents and no daemon-side chain exists to
// summarize. The daemon rolls a subagent's chain up with summarizeChain. Both
// numbers land in the same collapsed row, so the two have to agree on
// identical input — otherwise a figure changes under the reader the moment a
// fetched sidecar replaces a local grouping.
//
// The transcript package is imported here and nowhere in src: its module graph
// reaches node:fs, which cannot be bundled into a webview. The constant this
// view mirrors is pinned below instead.

import { describe, expect, it } from 'vitest';

import type { ChatItem } from '@sessionplane/protocol';
import { SIDECAR_TRUNCATION_SUBTYPE as TRANSCRIPT_TRUNCATION_SUBTYPE } from '@sessionplane/transcript';
import { summarizeChain } from '@sessionplane/transcript';

import { SIDECAR_TRUNCATION_SUBTYPE } from '../src/blocks.js';
import { summarizeItems } from '../src/folds.js';

const at = (seconds: number): string =>
  new Date(Date.parse('2026-08-12T12:00:00.000Z') + seconds * 1000).toISOString();

function tool(id: string, extra: Partial<Extract<ChatItem, { kind: 'tool' }>> = {}): ChatItem {
  return { kind: 'tool', id, name: 'Bash', input: {}, status: 'ok', ...extra };
}

const CHAINS: Record<string, ChatItem[]> = {
  'plain tool run': [
    tool('t1', { timestamp: at(0), completedAt: at(4) }),
    tool('t2', { timestamp: at(5), completedAt: at(9) }),
  ],
  'a run with a checklist call in it': [
    tool('t1', { timestamp: at(0), completedAt: at(4) }),
    {
      kind: 'todo',
      id: 'toolu_todo',
      timestamp: at(5),
      entries: [
        { content: 'read the reducer', status: 'completed', activeForm: 'reading the reducer' },
        { content: 'write the card', status: 'in_progress', activeForm: 'writing the card' },
      ],
    },
    tool('t2', { timestamp: at(6), completedAt: at(9) }),
  ],
  'a run ending in a long command': [
    tool('t1', { timestamp: at(0), completedAt: at(1) }),
    tool('t2', { timestamp: at(2), completedAt: at(600) }),
  ],
  'a run ending in a nested subagent that kept working': [
    tool('t1', { timestamp: at(0), completedAt: at(3) }),
    {
      kind: 'subagent',
      id: 'toolu_a',
      agentType: 'Explore',
      description: 'read the reducer',
      status: 'ok',
      timestamp: at(4),
      items: [
        tool('n1', { timestamp: at(6), completedAt: at(40) }),
        { kind: 'assistant-text', id: 'n2', text: 'done', timestamp: at(120) },
      ],
    },
  ],
  'a subagent nested two deep': [
    {
      kind: 'subagent',
      id: 'toolu_a',
      agentType: 'Explore',
      description: 'outer',
      status: 'ok',
      timestamp: at(0),
      items: [
        {
          kind: 'subagent',
          id: 'toolu_b',
          agentType: 'Plan',
          description: 'inner',
          status: 'ok',
          timestamp: at(1),
          items: [tool('n1', { timestamp: at(2), completedAt: at(300) })],
        },
      ],
    },
  ],
  'files, an error and a pending call': [
    tool('t1', {
      name: 'Edit',
      timestamp: at(0),
      completedAt: at(1),
      file: { filePath: '/a.ts' },
    }),
    tool('t2', { name: 'Edit', timestamp: at(2), file: { filePath: '/b.ts' }, status: 'error' }),
    tool('t3', { timestamp: at(3), status: 'pending' }),
  ],
  // B46: token cost is rolled up by both, so the two must count it the same
  // way — one response spread over several items, and a growing reading
  // within that response.
  'a run carrying token usage': [
    {
      kind: 'assistant-text',
      id: 'a:0',
      text: 'looking',
      timestamp: at(0),
      usage: { responseId: 'msg_1', contextTokens: 10_400, outputTokens: 13 },
    },
    tool('t1', { timestamp: at(1), completedAt: at(2), usage: { responseId: 'msg_1', contextTokens: 10_400, outputTokens: 13 } }),
    tool('t2', { timestamp: at(3), completedAt: at(4), usage: { responseId: 'msg_1', contextTokens: 10_400, outputTokens: 284 } }),
    tool('t3', { timestamp: at(5), completedAt: at(6), usage: { responseId: 'msg_2', contextTokens: 15_000, outputTokens: 109 } }),
  ],
  'a nested subagent whose own tokens stay its own': [
    tool('t1', { timestamp: at(0), completedAt: at(1), usage: { responseId: 'msg_1', contextTokens: 900, outputTokens: 40 } }),
    {
      kind: 'subagent',
      id: 'toolu_a',
      agentType: 'Explore',
      description: 'inner',
      status: 'ok',
      timestamp: at(2),
      usage: { responseId: 'msg_2', contextTokens: 1_100, outputTokens: 60 },
      items: [tool('n1', { timestamp: at(3), completedAt: at(4), usage: { responseId: 'msg_inner', contextTokens: 500_000, outputTokens: 2_000 } })],
    },
  ],
  'nothing timed at all': [tool('t1'), tool('t2')],
  'a single record, so no span': [tool('t1', { timestamp: at(0) })],
  empty: [],
};

describe('summarizeItems agrees with the daemon', () => {
  for (const [name, items] of Object.entries(CHAINS)) {
    it(`matches summarizeChain on ${name}`, () => {
      expect(summarizeItems(items)).toEqual(summarizeChain(items));
    });
  }

  it('measures a chain ending in a nested subagent to when that subagent stopped', () => {
    // The drift this pins: reading only the subagent's spawn time stops the
    // clock at the launch and under-reports the chain by everything the
    // subagent then did.
    const chain = CHAINS['a run ending in a nested subagent that kept working'] ?? [];
    expect(summarizeItems(chain).elapsedMs).toBe(120_000);
  });

  // toEqual above would be satisfied by both rollups reporting nothing, which
  // is precisely the agreement that would hide a broken counter (B46).
  it('actually reports a token figure on the chains that carry usage', () => {
    // Newest context (msg_2's 15,000) plus both responses' output.
    const carrying = CHAINS['a run carrying token usage'] ?? [];
    expect(summarizeItems(carrying).tokens).toBe(15_000 + 284 + 109);

    const nested = CHAINS['a nested subagent whose own tokens stay its own'] ?? [];
    // The nested subagent's own half-million is not the parent's to report;
    // only the spawn's own response counts here.
    expect(summarizeItems(nested).tokens).toBe(1_100 + 40 + 60);
  });
});

describe('the truncation marker this view mirrors', () => {
  it('is the subtype the transcript package writes', () => {
    expect(SIDECAR_TRUNCATION_SUBTYPE).toBe(TRANSCRIPT_TRUNCATION_SUBTYPE);
  });
});
