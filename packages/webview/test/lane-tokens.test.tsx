// B46: a subagent row says what it cost, on the collapsed row rather than only
// inside the panel a reader has to open first.
//
// Two sources feed it and they have to agree in kind: a live task row carries
// the substrate's own usage while the runner drives the subagent, and the
// chain summary counts the sidecar's records once the run is over. Before
// this, only the live half existed, so every finished subagent — nearly all of
// what a transcript holds — reported everything about itself except its cost.

import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { ChatItem, TaskSummary } from '@sessionplane/protocol';

import { ChatItemView } from '../src/blocks.js';
import {
  DelegationProvider,
  delegationStats,
  formatTokenCount,
  type DelegationContextValue,
  type SubagentTranscript,
} from '../src/delegation.js';

function subagent(extra: Partial<Extract<ChatItem, { kind: 'subagent' }>> = {}): ChatItem {
  return {
    kind: 'subagent',
    id: 'toolu_task',
    agentType: 'Explore',
    description: 'Explored the transcript protocol',
    status: 'ok',
    items: [],
    ...extra,
  };
}

function withDelegation(
  ui: JSX.Element,
  overrides: Partial<DelegationContextValue> = {},
): ReturnType<typeof render> {
  const value: DelegationContextValue = {
    transcripts: {},
    requestTranscript: () => undefined,
    stopTask: () => undefined,
    ...overrides,
  };
  return render(<DelegationProvider value={value}>{ui}</DelegationProvider>);
}

const asSubagent = (item: ChatItem): Extract<ChatItem, { kind: 'subagent' }> =>
  item as Extract<ChatItem, { kind: 'subagent' }>;

describe('formatTokenCount', () => {
  it('keeps a small count whole and scales the rest', () => {
    // Real subagent runs reach seven figures, and the row this sits in is
    // read by scanning it.
    expect(formatTokenCount(842)).toBe('842 tokens');
    expect(formatTokenCount(1_216)).toBe('1.2k tokens');
    expect(formatTokenCount(24_311)).toBe('24k tokens');
    expect(formatTokenCount(96_150)).toBe('96k tokens');
    expect(formatTokenCount(1_216_341)).toBe('1.2M tokens');
    expect(formatTokenCount(14_800_000)).toBe('15M tokens');
    // The threshold reads the rounded figure, so this is not "1000k tokens".
    expect(formatTokenCount(999_700)).toBe('1.0M tokens');
  });

  it('says nothing for a figure that is not one', () => {
    expect(formatTokenCount(Number.NaN)).toBe('');
    expect(formatTokenCount(-1)).toBe('');
  });
});

describe('a finished subagent reports its cost', () => {
  it('takes tokens off the chain summary when no runner is reporting', () => {
    const item = asSubagent(
      subagent({
        agentId: 'agent-1',
        summary: {
          stepCount: 40,
          toolNames: ['Bash'],
          elapsedMs: 14_000,
          tokens: 96_150,
          status: 'ok',
        },
      }),
    );
    expect(delegationStats(item, undefined)).toEqual({
      source: 'cold',
      steps: 40,
      elapsedMs: 14_000,
      tokens: 96_150,
    });
  });

  it('shows it on the collapsed row, not only in the opened panel', () => {
    const item = subagent({
      agentId: 'agent-1',
      summary: { stepCount: 40, toolNames: ['Bash'], tokens: 96_150, status: 'ok' },
    });
    const { container } = withDelegation(<ChatItemView item={item} />, { tasks: [] });
    const chip = container.querySelector('.item.subagent > summary .chain-tokens');
    expect(chip?.textContent).toBe('96k tokens');
    // And exactly, spelled out, in the strip inside the panel.
    const stats = [...container.querySelectorAll('.stat')].map((el) => el.textContent);
    expect(stats).toContain('96,150 tokens');
  });

  it('draws no chip at all when nothing counted the tokens', () => {
    // An older transcript, or a window opening after the responses it covers.
    // A zero here would claim the subagent cost nothing.
    const item = subagent({
      agentId: 'agent-1',
      summary: { stepCount: 40, toolNames: ['Bash'], status: 'ok' },
    });
    const { container } = withDelegation(<ChatItemView item={item} />, { tasks: [] });
    expect(container.querySelector('.chain-tokens')).toBeNull();
  });

  it('takes them from a fetched sidecar for a lane holding no chain of its own', () => {
    const transcripts: Record<string, SubagentTranscript> = {
      'agent-1': {
        status: 'ready',
        items: [],
        summary: { stepCount: 5, toolNames: ['Read'], tokens: 80_995, status: 'ok' },
      },
    };
    const item = subagent({ agentId: 'agent-1', summary: undefined });
    const { container } = withDelegation(<ChatItemView item={item} />, {
      tasks: [],
      transcripts,
    });
    expect(container.querySelector('.chain-tokens')?.textContent).toBe('81k tokens');
  });
});

describe('a running subagent reports its cost', () => {
  const liveTask: TaskSummary = {
    taskId: 'agent-1',
    kind: 'subagent',
    label: 'Explored the transcript protocol',
    state: 'running',
    stepCount: 4,
    tokens: 12_345,
    elapsedMs: 9_000,
  };

  it('prefers the runner figure while it is driving', () => {
    const item = asSubagent(
      subagent({
        agentId: 'agent-1',
        status: 'pending',
        summary: { stepCount: 2, toolNames: ['Bash'], tokens: 9_000, status: 'pending' },
      }),
    );
    expect(delegationStats(item, liveTask).tokens).toBe(12_345);
  });

  it('falls back to the chain count before the first usage event lands', () => {
    // A runner reports steps as soon as it sees a tool call but usage only
    // when the substrate sends it. Both count the same subagent's work, so
    // the row shows what it has rather than going blank.
    const { tokens: _dropped, ...noTokens } = liveTask;
    const item = asSubagent(
      subagent({
        agentId: 'agent-1',
        status: 'pending',
        summary: { stepCount: 2, toolNames: ['Bash'], tokens: 9_000, status: 'pending' },
      }),
    );
    const stats = delegationStats(item, noTokens);
    expect(stats.source).toBe('live');
    expect(stats.tokens).toBe(9_000);
  });

  it('still reports nothing when neither source has counted anything', () => {
    const { tokens: _dropped, ...noTokens } = liveTask;
    const item = asSubagent(
      subagent({
        agentId: 'agent-1',
        status: 'pending',
        summary: { stepCount: 2, toolNames: ['Bash'], status: 'pending' },
      }),
    );
    expect(delegationStats(item, noTokens).tokens).toBeUndefined();
  });
});
