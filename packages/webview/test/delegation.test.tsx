import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { ChainSummary, ChatItem, TaskSummary } from '@vsagent/protocol';

import { ChatItemView, ToolChainView } from '../src/blocks.js';
import { vscodeApi } from '../src/bridge.js';
import {
  DelegationProvider,
  blocksParentReply,
  delegationStats,
  findTask,
  type DelegationContextValue,
  type SubagentTranscript,
} from '../src/delegation.js';
import { MIN_FOLDED_CHAIN_TOOLS, groupRows, summarizeItems } from '../src/folds.js';

function tool(id: string, name: string, extra: Partial<Extract<ChatItem, { kind: 'tool' }>> = {}) {
  return {
    kind: 'tool' as const,
    id,
    name,
    input: {},
    status: 'ok' as const,
    ...extra,
  };
}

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
    running: false,
    transcripts: {},
    requestTranscript: () => undefined,
    stopTask: () => undefined,
    ...overrides,
  };
  return render(<DelegationProvider value={value}>{ui}</DelegationProvider>);
}

describe('groupRows', () => {
  it('folds a run of consecutive tool calls into one row', () => {
    const items: ChatItem[] = [
      { kind: 'user', id: 'u1', text: 'go' },
      tool('t1', 'Grep'),
      tool('t2', 'Read'),
      tool('t3', 'Bash'),
      { kind: 'assistant-text', id: 'a1', text: 'done' },
    ];
    const rows = groupRows(items);
    expect(rows.map((row) => row.kind)).toEqual(['item', 'tool-chain', 'item']);
    const chain = rows[1];
    if (chain?.kind !== 'tool-chain') throw new Error('expected a folded chain');
    expect(chain.items.map((t) => t.id)).toEqual(['t1', 't2', 't3']);
    // The id is the run's first call, so the row keeps its identity as the run grows.
    expect(chain.id).toBe('chain:t1');
    expect(groupRows([...items, tool('t4', 'Edit')])[1]?.id).toBe('chain:t1');
  });

  it('leaves a run shorter than the fold threshold as individual rows', () => {
    const items: ChatItem[] = [tool('t1', 'Grep'), tool('t2', 'Read')];
    expect(items.length).toBeLessThan(MIN_FOLDED_CHAIN_TOOLS);
    expect(groupRows(items).map((row) => row.kind)).toEqual(['item', 'item']);
  });

  it('breaks a run at any non-tool item', () => {
    const items: ChatItem[] = [
      tool('t1', 'Grep'),
      tool('t2', 'Read'),
      { kind: 'assistant-text', id: 'a1', text: 'thinking out loud' },
      tool('t3', 'Bash'),
      tool('t4', 'Bash'),
      tool('t5', 'Bash'),
    ];
    const rows = groupRows(items);
    expect(rows.map((row) => row.kind)).toEqual(['item', 'item', 'item', 'tool-chain']);
  });
});

describe('summarizeItems', () => {
  it('counts steps and tool names and measures to a tool call return', () => {
    const summary = summarizeItems([
      tool('t1', 'Grep', { timestamp: '2026-08-01T00:00:00.000Z' }),
      tool('t2', 'Read', { timestamp: '2026-08-01T00:00:01.000Z' }),
      tool('t3', 'Bash', {
        timestamp: '2026-08-01T00:00:02.000Z',
        completedAt: '2026-08-01T00:00:14.000Z',
      }),
    ]);
    expect(summary.stepCount).toBe(3);
    expect(summary.toolNames).toEqual(['Grep', 'Read', 'Bash']);
    expect(summary.elapsedMs).toBe(14_000);
    expect(summary.status).toBe('ok');
  });

  it('reports no duration when the chain carries fewer than two timestamps', () => {
    expect(summarizeItems([tool('t1', 'Grep')]).elapsedMs).toBeUndefined();
  });

  it('takes the worst outcome in the chain and counts distinct files', () => {
    const summary = summarizeItems([
      tool('t1', 'Read', { file: { filePath: '/x/y.ts' } }),
      tool('t2', 'Read', { file: { filePath: '/x/y.ts' } }),
      tool('t3', 'Bash', { status: 'error' }),
    ]);
    expect(summary.status).toBe('error');
    expect(summary.filesTouched).toBe(1);
  });
});

describe('ToolChainView', () => {
  it('collapses a settled run to one line of lead plus metrics', () => {
    const items = [
      tool('t1', 'Grep', { input: { pattern: 'transcript' }, timestamp: '2026-08-01T00:00:00.000Z' }),
      tool('t2', 'Read', { timestamp: '2026-08-01T00:00:03.000Z' }),
      tool('t3', 'Bash', { timestamp: '2026-08-01T00:00:14.000Z' }),
    ];
    const { container } = render(<ToolChainView items={items} />);
    const details = container.querySelector('details');
    expect(details?.open).toBe(false);
    expect(container.querySelector('.tool-name')?.textContent).toBe('Grep transcript');
    expect(container.querySelector('.chain-metrics')?.textContent).toBe(
      '3 steps · 14s · Grep, Read, Bash',
    );
  });

  it('opens a run that is still going or that failed', () => {
    const pending = render(
      <ToolChainView items={[tool('t1', 'Grep'), tool('t2', 'Read'), tool('t3', 'Bash', { status: 'pending' })]} />,
    );
    expect(pending.container.querySelector('details')?.open).toBe(true);

    const failed = render(
      <ToolChainView items={[tool('t4', 'Grep'), tool('t5', 'Read'), tool('t6', 'Bash', { status: 'error' })]} />,
    );
    expect(failed.container.querySelector('details')?.open).toBe(true);
  });

  it('renders every call in the run inside the fold', () => {
    const items = [
      tool('t1', 'Bash', { input: { command: 'ls -la' } }),
      tool('t2', 'Bash', { input: { command: 'pwd' } }),
      tool('t3', 'Bash', { input: { command: 'whoami' } }),
    ];
    const { container } = render(<ToolChainView items={items} />);
    const commands = [...container.querySelectorAll('pre.command')].map((el) => el.textContent);
    expect(commands).toEqual(['$ ls -la', '$ pwd', '$ whoami']);
  });
});

describe('subagent fold', () => {
  it('collapses to the description plus the protocol-worded metrics', () => {
    const summary: ChainSummary = {
      stepCount: 11,
      toolNames: ['grep', 'read', 'bash'],
      elapsedMs: 14_000,
      status: 'ok',
    };
    const { container } = withDelegation(<ChatItemView item={subagent({ summary })} />);
    expect(container.querySelector('details')?.open).toBe(false);
    expect(container.querySelector('.tool-name')?.textContent).toBe(
      'Explored the transcript protocol',
    );
    expect(container.querySelector('.chain-metrics')?.textContent).toBe(
      '11 steps · 14s · grep, read, bash',
    );
    expect(container.querySelector('.agent-type')?.textContent).toBe('Explore');
  });

  it('summarizes its own items when the daemon sent no rollup', () => {
    const item = subagent({
      summary: undefined,
      items: [
        tool('s1', 'Grep', { timestamp: '2026-08-01T00:00:00.000Z' }),
        tool('s2', 'Read', { timestamp: '2026-08-01T00:00:02.000Z' }),
      ],
    });
    const { container } = withDelegation(<ChatItemView item={item} />);
    expect(container.querySelector('.chain-metrics')?.textContent).toBe('2 steps · 2s · Grep, Read');
  });

  it('renders the subagent conversation in its own scrolling panel', () => {
    const item = subagent({
      items: [{ kind: 'assistant-text', id: 's1a', text: 'inner result' }],
    });
    const { container } = withDelegation(<ChatItemView item={item} />);
    expect(container.querySelector('.subagent-scroll')?.textContent).toContain('inner result');
  });
});

describe('subagent stat strip', () => {
  const liveTask: TaskSummary = {
    taskId: 'agent-1',
    kind: 'subagent',
    label: 'Explored the transcript protocol',
    state: 'running',
    stepCount: 4,
    tokens: 12_345,
    elapsedMs: 9_000,
  };

  it('reads a running subagent off its live task row', () => {
    const item = subagent({
      agentId: 'agent-1',
      status: 'pending',
      summary: { stepCount: 99, toolNames: ['grep'], status: 'pending' },
    });
    const { container } = withDelegation(<ChatItemView item={item} />, { tasks: [liveTask] });
    const stats = [...container.querySelectorAll('.stat')].map((el) => el.textContent);
    expect(stats).toEqual(['4 steps', '12,345 tokens', '9s']);
  });

  it('reads a finished subagent off its chain summary', () => {
    const item = subagent({
      agentId: 'agent-1',
      summary: { stepCount: 11, toolNames: ['grep'], elapsedMs: 14_000, filesTouched: 3, status: 'ok' },
    });
    // Attached with nothing running: an empty task list is not a task row.
    const { container } = withDelegation(<ChatItemView item={item} />, { tasks: [] });
    const stats = [...container.querySelectorAll('.stat')].map((el) => el.textContent);
    expect(stats).toEqual(['11 steps', '3 files read/edited', '14s']);
  });

  it('takes files read/edited from a fetched transcript, which the live path never carries', () => {
    const item = subagent({ agentId: 'agent-1', status: 'pending', summary: undefined });
    const transcripts: Record<string, SubagentTranscript> = {
      'agent-1': {
        status: 'ready',
        items: [],
        summary: { stepCount: 4, toolNames: ['Read'], filesTouched: 7, status: 'pending' },
      },
    };
    const { container } = withDelegation(<ChatItemView item={item} />, {
      tasks: [liveTask],
      transcripts,
    });
    const stats = [...container.querySelectorAll('.stat')].map((el) => el.textContent);
    expect(stats).toContain('7 files read/edited');
    // The live row still owns the numbers it does report.
    expect(stats).toContain('4 steps');
    expect(stats).toContain('12,345 tokens');
  });

  it('renders no strip at all when nothing is known', () => {
    const { container } = withDelegation(
      <ChatItemView item={subagent({ summary: undefined })} />,
    );
    expect(container.querySelector('.stat-strip')).toBeNull();
  });

  it('matches a task by the tool call that spawned it as well as by agentId', () => {
    const item = subagent({ agentId: 'agent-1' }) as Extract<ChatItem, { kind: 'subagent' }>;
    expect(findTask(item, [liveTask])?.taskId).toBe('agent-1');
    const byToolUse: TaskSummary = { ...liveTask, taskId: 'other', toolUseId: 'toolu_task' };
    expect(findTask(item, [byToolUse])?.taskId).toBe('other');
    expect(findTask(item, undefined)).toBeUndefined();
    expect(findTask(item, [])).toBeUndefined();
  });

  it('labels the source of its numbers', () => {
    const item = subagent({ summary: { stepCount: 2, toolNames: [], status: 'ok' } }) as Extract<
      ChatItem,
      { kind: 'subagent' }
    >;
    expect(delegationStats(item, undefined).source).toBe('cold');
    expect(delegationStats(item, liveTask).source).toBe('live');
  });
});

describe('subagent controls', () => {
  const runningTask: TaskSummary = {
    taskId: 'agent-1',
    kind: 'subagent',
    label: 'Explored the transcript protocol',
    state: 'running',
  };

  it('offers Cancel only while the task is running', () => {
    const item = subagent({ agentId: 'agent-1', status: 'pending' });
    const live = withDelegation(<ChatItemView item={item} />, { tasks: [runningTask] });
    expect(live.container.querySelector('.delegation-control.cancel')).not.toBeNull();

    for (const state of ['ok', 'error', 'stopped'] as const) {
      const settled = withDelegation(<ChatItemView item={item} />, {
        tasks: [{ ...runningTask, state }],
      });
      expect(settled.container.querySelector('.delegation-control.cancel')).toBeNull();
    }

    // No runner at all: nothing to stop.
    const cold = withDelegation(<ChatItemView item={subagent({ agentId: 'agent-1' })} />);
    expect(cold.container.querySelector('.delegation-control.cancel')).toBeNull();
  });

  it('stops the task by its task id and disarms until the daemon answers', () => {
    const stopped: string[] = [];
    const item = subagent({ agentId: 'agent-1', status: 'pending' });
    const { container } = withDelegation(<ChatItemView item={item} />, {
      tasks: [runningTask],
      stopTask: (taskId) => stopped.push(taskId),
    });
    const cancel = container.querySelector<HTMLButtonElement>('.delegation-control.cancel');
    if (cancel === null) throw new Error('cancel not rendered');
    fireEvent.click(cancel);
    fireEvent.click(cancel);
    expect(stopped).toEqual(['agent-1']);
    expect(
      container.querySelector<HTMLButtonElement>('.delegation-control.cancel')?.disabled,
    ).toBe(true);
  });

  it('re-arms Cancel and says why when the daemon refused the stop', () => {
    const item = subagent({ agentId: 'agent-1', status: 'pending' });
    const { container } = withDelegation(<ChatItemView item={item} />, {
      tasks: [runningTask],
      taskErrors: { 'agent-1': 'That task already finished.' },
    });
    expect(
      container.querySelector<HTMLButtonElement>('.delegation-control.cancel')?.disabled,
    ).toBe(false);
    expect(container.querySelector('.delegation-error')?.textContent).toBe(
      'That task already finished.',
    );
  });

  it('offers Follow output only while the task is running', () => {
    const item = subagent({ agentId: 'agent-1', status: 'pending' });
    const live = withDelegation(<ChatItemView item={item} />, { tasks: [runningTask] });
    const follow = live.container.querySelector<HTMLButtonElement>('.delegation-control.follow');
    if (follow === null) throw new Error('follow not rendered');
    expect(follow.textContent).toBe('Follow output');
    fireEvent.click(follow);
    expect(
      live.container.querySelector('.delegation-control.follow')?.textContent,
    ).toBe('Following output');

    const cold = withDelegation(<ChatItemView item={subagent({ agentId: 'agent-1' })} />);
    expect(cold.container.querySelector('.delegation-control.follow')).toBeNull();
  });

  it('hides Open transcript when the subagent has no agentId to open', () => {
    const { container } = withDelegation(<ChatItemView item={subagent()} />);
    expect(container.querySelector('.delegation-control.open-transcript')).toBeNull();
  });

  it('asks the host for the sidecar transcript and renders what comes back', () => {
    const asked: string[] = [];
    const item = subagent({ agentId: 'agent-1' });
    const { container } = withDelegation(<ChatItemView item={item} />, {
      requestTranscript: (agentId) => asked.push(agentId),
    });
    const open = container.querySelector<HTMLButtonElement>('.delegation-control.open-transcript');
    if (open === null) throw new Error('open transcript not rendered');
    expect(open.textContent).toBe('Open transcript');
    fireEvent.click(open);
    expect(asked).toEqual(['agent-1']);

    const loaded = withDelegation(<ChatItemView item={item} />, {
      transcripts: {
        'agent-1': {
          status: 'ready',
          items: [{ kind: 'assistant-text', id: 'x1', text: 'sidecar body' }],
          summary: { stepCount: 1, toolNames: ['Read'], status: 'ok' },
        },
      },
    });
    expect(loaded.container.querySelector('.subagent-scroll')?.textContent).toContain(
      'sidecar body',
    );
    // The control is spent once its transcript is in hand.
    expect(loaded.container.querySelector('.delegation-control.open-transcript')).toBeNull();
  });

  it('shows a failed sidecar read instead of an empty panel', () => {
    const { container } = withDelegation(<ChatItemView item={subagent({ agentId: 'agent-1' })} />, {
      transcripts: { 'agent-1': { status: 'error', message: 'No transcript for that subagent.' } },
    });
    expect(container.querySelector('.delegation-error')?.textContent).toBe(
      'No transcript for that subagent.',
    );
  });

  it('posts the bridge messages when rendered outside a provider', () => {
    const posted: unknown[] = [];
    const api = vscodeApi();
    const originalPost = api.postMessage;
    api.postMessage = (m) => posted.push(m);
    try {
      const { container } = render(<ChatItemView item={subagent({ agentId: 'agent-1' })} />);
      container.querySelector<HTMLButtonElement>('.delegation-control.open-transcript')?.click();
      expect(posted).toEqual([{ type: 'loadSubagentTranscript', agentId: 'agent-1' }]);
    } finally {
      api.postMessage = originalPost;
    }
  });
});

describe('blocks the reply tag', () => {
  it('marks only a call the running turn has not been handed back', () => {
    const pending = subagent({ status: 'pending' }) as Extract<ChatItem, { kind: 'subagent' }>;
    const settled = subagent({ status: 'ok' }) as Extract<ChatItem, { kind: 'subagent' }>;
    expect(blocksParentReply(pending, true)).toBe(true);
    // The async launch path: the parent has its acknowledgement and moved on
    // while the subagent keeps working.
    expect(blocksParentReply(settled, true)).toBe(false);
    expect(blocksParentReply(pending, false)).toBe(false);
  });

  it('renders the tag and the note only while the reply is waiting', () => {
    const waiting = withDelegation(<ChatItemView item={subagent({ status: 'pending' })} />, {
      running: true,
    });
    expect(waiting.container.querySelector('.blocking-tag')?.textContent).toBe('blocks the reply');
    expect(waiting.container.querySelector('.blocking-note')?.textContent).toBe(
      'Parent resumes when this returns',
    );

    const launched = withDelegation(<ChatItemView item={subagent({ status: 'ok' })} />, {
      running: true,
      tasks: [{ taskId: 'agent-1', kind: 'subagent', label: 'work', state: 'running' }],
    });
    expect(launched.container.querySelector('.blocking-tag')).toBeNull();
    expect(launched.container.querySelector('.blocking-note')).toBeNull();
  });
});
