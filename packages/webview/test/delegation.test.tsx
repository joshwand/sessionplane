import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ChainSummary, ChatItem, TaskSummary } from '@sessionplane/protocol';

import { ChatItemView, SIDECAR_TRUNCATION_SUBTYPE, ToolChainView } from '../src/blocks.js';
import { vscodeApi } from '../src/bridge.js';
import {
  DelegationProvider,
  delegationStats,
  findTask,
  transcriptRef,
  type DelegationContextValue,
  type SubagentTranscript,
} from '../src/delegation.js';
import { MIN_FOLDED_CHAIN_TOOLS, groupRows, summarizeItems, type ToolItem } from '../src/folds.js';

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

  // A row derived from a sidecar matches the same item a runner's row would,
  // and carries no numbers. Reading it as the live source blanked the strip
  // of the steps and elapsed time the chain summary had, and then explained
  // the blank as a live reading.
  it('keeps the chain summary when the matching task row reports no numbers', () => {
    const item = subagent({
      agentId: 'agent-1',
      summary: { stepCount: 11, toolNames: ['grep'], elapsedMs: 14_000, status: 'ok' },
    }) as Extract<ChatItem, { kind: 'subagent' }>;
    const cold: TaskSummary = {
      taskId: 'agent-1',
      kind: 'subagent',
      label: 'Explored the transcript protocol',
      state: 'closed',
      origin: 'transcript',
    };
    expect(delegationStats(item, cold)).toEqual({ source: 'cold', steps: 11, elapsedMs: 14_000 });
    // Promoting the same row to running says the subagent is still working;
    // it does not give the row numbers it never had.
    expect(delegationStats(item, { ...cold, state: 'running' })).toEqual({
      source: 'cold',
      steps: 11,
      elapsedMs: 14_000,
    });
    // A runner row with nothing reported yet is in the same position.
    const { origin: _origin, ...unreported } = cold;
    expect(delegationStats(item, unreported).source).toBe('cold');
  });
});

describe('subagent controls', () => {
  const runningTask: TaskSummary = {
    taskId: 'agent-1',
    kind: 'subagent',
    label: 'Explored the transcript protocol',
    state: 'running',
  };

  describe('status mark', () => {
    const markOf = (container: HTMLElement): string | null =>
      container.querySelector('summary .glyph')?.getAttribute('aria-label') ?? null;
    const classOf = (container: HTMLElement): string =>
      container.querySelector('details.subagent')?.className ?? '';

    it('shows running, not succeeded, for an ok item whose task row is running', () => {
      const item = subagent({ agentId: 'agent-1', status: 'ok' });
      const { container } = withDelegation(<ChatItemView item={item} />, { tasks: [runningTask] });
      const pending = withDelegation(<ChatItemView item={subagent({ status: 'pending' })} />);
      expect(markOf(container)).toBe(markOf(pending.container));
      expect(markOf(container)).not.toBe(
        markOf(withDelegation(<ChatItemView item={item} />).container),
      );
      expect(container.querySelector('summary .glyph')?.textContent).not.toBe('✓');
      expect(classOf(container)).toContain('subagent-pending');
      expect(classOf(container)).not.toContain('subagent-ok');
    });

    it('keeps the check once the task row is terminal', () => {
      const item = subagent({ agentId: 'agent-1', status: 'ok' });
      const { container } = withDelegation(<ChatItemView item={item} />, {
        tasks: [{ ...runningTask, state: 'ok' }],
      });
      expect(container.querySelector('summary .glyph')?.textContent).toBe('✓');
      expect(classOf(container)).toContain('subagent-ok');
    });

    it('keeps the check when there is no task row', () => {
      const item = subagent({ agentId: 'agent-1', status: 'ok' });
      const { container } = withDelegation(<ChatItemView item={item} />, { tasks: [] });
      expect(container.querySelector('summary .glyph')?.textContent).toBe('✓');
      expect(classOf(container)).toContain('subagent-ok');
    });

    it('never masks an error with a running task row', () => {
      const item = subagent({ agentId: 'agent-1', status: 'error' });
      const { container } = withDelegation(<ChatItemView item={item} />, { tasks: [runningTask] });
      expect(container.querySelector('summary .glyph')?.textContent).toBe('✕');
      expect(classOf(container)).toContain('subagent-error');
    });
  });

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

    // A row derived from a sidecar can say 'running' — the file is still
    // growing — without anyone here holding a handle to stop it. The panel
    // follows that run; it must not offer to cancel it.
    const observed = withDelegation(<ChatItemView item={item} />, {
      tasks: [{ ...runningTask, origin: 'transcript' }],
    });
    expect(observed.container.querySelector('.delegation-control.cancel')).toBeNull();
    expect(observed.container.querySelector('.delegation-control.follow')).not.toBeNull();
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

  it('offers Open transcript by toolUseId when the row has no agentId', () => {
    // About a third of sidecars carry no metadata file, so reduce.ts never
    // learns their agentId; the row's own id is the Agent call that spawned
    // them, which the daemon resolves to the same sidecar.
    const asked: { agentId?: string; toolUseId?: string }[] = [];
    const { container } = withDelegation(<ChatItemView item={subagent()} />, {
      requestTranscript: (ref) => asked.push(ref),
    });
    const open = container.querySelector<HTMLButtonElement>('.delegation-control.open-transcript');
    if (open === null) throw new Error('open transcript not rendered');
    fireEvent.click(open);
    expect(asked).toEqual([{ toolUseId: 'toolu_task' }]);
  });

  it('sends both identifiers when the row holds both', () => {
    const asked: { agentId?: string; toolUseId?: string }[] = [];
    const { container } = withDelegation(
      <ChatItemView item={subagent({ agentId: 'agent-1' })} />,
      { requestTranscript: (ref) => asked.push(ref) },
    );
    container.querySelector<HTMLButtonElement>('.delegation-control.open-transcript')?.click();
    expect(asked).toEqual([{ agentId: 'agent-1', toolUseId: 'toolu_task' }]);
  });

  it('hides Open transcript when the row has neither identifier', () => {
    const { container } = withDelegation(<ChatItemView item={subagent({ id: '' })} />);
    expect(container.querySelector('.delegation-control.open-transcript')).toBeNull();
  });

  it('finds a transcript fetched under the toolUseId', () => {
    const { container } = withDelegation(<ChatItemView item={subagent()} />, {
      transcripts: {
        toolu_task: {
          status: 'ready',
          items: [{ kind: 'assistant-text', id: 'x1', text: 'body by tool use id' }],
          summary: { stepCount: 1, toolNames: ['Read'], status: 'ok' },
        },
      },
    });
    expect(container.querySelector('.subagent-scroll')?.textContent).toContain(
      'body by tool use id',
    );
    expect(container.querySelector('.delegation-control.open-transcript')).toBeNull();
  });

  const lines = (count: number, from = 0): ChatItem[] =>
    Array.from({ length: count }, (_, i) => ({
      kind: 'assistant-text' as const,
      id: `x${from + i}`,
      text: `line ${from + i}`,
    }));

  it('caps the rendered subagent body, keeping the newest records', () => {
    const { container } = withDelegation(<ChatItemView item={subagent({ items: lines(250) })} />);
    const rendered = [...container.querySelectorAll('.subagent-scroll .item')];
    expect(rendered.length).toBe(200);
    // The panel follows live output and the daemon bounds its reads from the
    // tail, so the end of the conversation is the part worth keeping.
    expect(rendered[0]?.textContent).toContain('line 50');
    expect(rendered[199]?.textContent).toContain('line 249');
    expect(container.querySelector('.body-truncated')?.textContent).toBe(
      'Showing the last 200 of 250 records in this transcript.',
    );
  });

  it('shows the daemon truncation notice as a banner rather than a folded system row', () => {
    const notice: ChatItem = {
      kind: 'system',
      id: 'sidecar-truncated:agent-1',
      subtype: SIDECAR_TRUNCATION_SUBTYPE,
      text: 'This subagent transcript is 8.0 MB; the earliest 4.0 MB are not shown. What follows is the end of the conversation.',
    };
    const { container } = withDelegation(
      <ChatItemView item={subagent({ items: [notice, ...lines(3)] })} />,
    );
    const banner = container.querySelector('.transcript-truncated');
    expect(banner?.textContent).toContain('the earliest 4.0 MB are not shown');
    // Not a <details> the reader has to find and open.
    expect(container.querySelector('details.system')).toBeNull();
  });

  it('says both truncations, distinctly, when both apply', () => {
    const notice: ChatItem = {
      kind: 'system',
      id: 'sidecar-truncated:agent-1',
      subtype: SIDECAR_TRUNCATION_SUBTYPE,
      text: 'This subagent transcript is 9.0 MB; the earliest 5.0 MB are not shown. What follows is the end of the conversation.',
    };
    const { container } = withDelegation(
      <ChatItemView item={subagent({ items: [notice, ...lines(250)] })} />,
    );
    // The daemon's fact: the payload is missing the start of the conversation.
    expect(container.querySelector('.transcript-truncated')?.textContent).toContain(
      'the earliest 5.0 MB are not shown',
    );
    // This view's fact: the payload holds more than is drawn. Counted over the
    // records, not including the notice itself.
    expect(container.querySelector('.body-truncated')?.textContent).toBe(
      'Showing the last 200 of 250 records in this transcript.',
    );
    // The cap can never drop the notice, which leads the payload.
    expect(container.querySelectorAll('.subagent-scroll .item').length).toBe(201);
  });

  it('asks the host for the sidecar transcript and renders what comes back', () => {
    const asked: string[] = [];
    const item = subagent({ agentId: 'agent-1' });
    const { container } = withDelegation(<ChatItemView item={item} />, {
      requestTranscript: (ref) => asked.push(ref.agentId ?? ''),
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
      expect(posted).toEqual([
        { type: 'loadSubagentTranscript', agentId: 'agent-1', toolUseId: 'toolu_task' },
      ]);
    } finally {
      api.postMessage = originalPost;
    }
  });
});

describe('what a pending delegation claims', () => {
  const liveTask: TaskSummary = {
    taskId: 'agent-1',
    kind: 'subagent',
    label: 'Explored the transcript protocol',
    state: 'running',
  };

  it('never tells the reader a pending call is blocking the reply', () => {
    // Most Agent calls launch asynchronously and settle a few seconds later,
    // and the session's running flag covers the whole session, so a call left
    // pending by an interrupt would claim to block a turn started long after
    // it. The view holds nothing that separates the two classes, so it says
    // nothing rather than guessing.
    const pending = withDelegation(<ChatItemView item={subagent({ status: 'pending' })} />, {
      tasks: [liveTask],
    });
    expect(pending.container.querySelector('.blocking-tag')).toBeNull();
    expect(pending.container.querySelector('.blocking-note')).toBeNull();
    expect(pending.container.textContent).not.toContain('blocks the reply');

    const stale = withDelegation(<ChatItemView item={subagent({ status: 'pending' })} />);
    expect(stale.container.querySelector('.blocking-tag')).toBeNull();
  });

  it('transcriptRef offers whichever identifiers the item holds', () => {
    expect(transcriptRef(subagent() as never)).toEqual({ toolUseId: 'toolu_task' });
    expect(transcriptRef(subagent({ agentId: 'a1' }) as never)).toEqual({
      agentId: 'a1',
      toolUseId: 'toolu_task',
    });
    expect(transcriptRef(subagent({ id: '' }) as never)).toEqual({});
  });
});

describe('a folded tool run', () => {
  const chainOf = (...statuses: ('pending' | 'ok' | 'error')[]): ToolItem[] =>
    statuses.map((status, i) => tool(`t${i}`, 'Bash', { status })) as ToolItem[];

  it('does not close itself when its last tool returns', () => {
    const live = chainOf('ok', 'ok', 'pending');
    const { container, rerender } = render(<ToolChainView items={live} />);
    const details = container.querySelector('details.tool-chain');
    expect(details?.hasAttribute('open')).toBe(true);
    // The tail tool returns: the fold must not snap shut over the output that
    // just arrived.
    rerender(<ToolChainView items={chainOf('ok', 'ok', 'ok')} />);
    expect(container.querySelector('details.tool-chain')?.hasAttribute('open')).toBe(true);
  });

  it('stays closed on a reader who closed it, even when a later call fails', () => {
    const { container, rerender } = render(<ToolChainView items={chainOf('ok', 'ok', 'pending')} />);
    const details = container.querySelector<HTMLDetailsElement>('details.tool-chain');
    if (details === null) throw new Error('chain not rendered');
    act(() => {
      details.open = false;
      details.dispatchEvent(new Event('toggle'));
    });
    expect(container.querySelector('details.tool-chain')?.hasAttribute('open')).toBe(false);
    rerender(<ToolChainView items={chainOf('ok', 'ok', 'error')} />);
    expect(container.querySelector('details.tool-chain')?.hasAttribute('open')).toBe(false);
  });

  it('keeps a fold the reader opened open once the run finishes clean', () => {
    const { container, rerender } = render(<ToolChainView items={chainOf('ok', 'ok', 'ok')} />);
    const details = container.querySelector<HTMLDetailsElement>('details.tool-chain');
    if (details === null) throw new Error('chain not rendered');
    act(() => {
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
    });
    // A new call joins the run and then returns: neither transition may take
    // the fold away from the reader who opened it.
    rerender(<ToolChainView items={chainOf('ok', 'ok', 'ok', 'pending')} />);
    rerender(<ToolChainView items={chainOf('ok', 'ok', 'ok', 'ok')} />);
    expect(container.querySelector('details.tool-chain')?.hasAttribute('open')).toBe(true);
  });

  it('starts closed for a run that was already finished and clean', () => {
    const { container } = render(<ToolChainView items={chainOf('ok', 'ok', 'ok')} />);
    expect(container.querySelector('details.tool-chain')?.hasAttribute('open')).toBe(false);
  });
});

describe('a stop that never settles', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('re-arms Cancel and says so when the task has not ended', () => {
    vi.useFakeTimers();
    const task: TaskSummary = {
      taskId: 'agent-1',
      kind: 'subagent',
      label: 'work',
      state: 'running',
    };
    const { container } = withDelegation(
      <ChatItemView item={subagent({ agentId: 'agent-1', status: 'pending' })} />,
      { tasks: [task] },
    );
    const cancel = container.querySelector<HTMLButtonElement>('.delegation-control.cancel');
    if (cancel === null) throw new Error('cancel not rendered');
    fireEvent.click(cancel);
    expect(
      container.querySelector<HTMLButtonElement>('.delegation-control.cancel')?.disabled,
    ).toBe(true);
    // stopTask resolves on acceptance, not settlement, and success posts
    // nothing; without a way out the button would stay disabled forever.
    act(() => {
      vi.advanceTimersByTime(15_000);
    });
    const after = container.querySelector<HTMLButtonElement>('.delegation-control.cancel');
    expect(after?.disabled).toBe(false);
    expect(after?.textContent).toBe('Cancel');
    expect(container.querySelector('.stop-stalled')?.textContent).toBe(
      'The stop was accepted, but this task has not ended yet. You can ask again.',
    );
  });
});

describe('folding across a prepended page', () => {
  it('keeps the leading fold\'s identity and adds rows when a page loads', () => {
    const window: ChatItem[] = [tool('t1', 'Bash'), tool('t2', 'Bash'), tool('t3', 'Bash')];
    const before = groupRows(window);
    expect(before.map((row) => row.id)).toEqual(['chain:t1']);

    // The page above is prepended and t1 is the seam: without it the new calls
    // merge into the leading fold, whose id then moves to the prepended call —
    // remounting the row the reader is anchored on — and no row is added at
    // all, so the load has nothing to show for itself.
    const seams = new Set(['t1']);
    const after = groupRows(
      [tool('t-1', 'Bash'), tool('t0', 'Bash'), tool('t00', 'Bash'), ...window],
      seams,
    );
    expect(after.map((row) => row.id)).toEqual(['chain:t-1', 'chain:t1']);
    expect(after.length).toBeGreaterThan(before.length);
  });

  it('leaves grouping alone when no seam is given', () => {
    const rows = groupRows([tool('t1', 'Bash'), tool('t2', 'Bash'), tool('t3', 'Bash')], new Set());
    expect(rows.map((row) => row.id)).toEqual(['chain:t1']);
  });
});
