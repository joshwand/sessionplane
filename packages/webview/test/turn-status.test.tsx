import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ChatItem, TaskSummary } from '@sessionplane/protocol';

import { StatusLine } from '../src/StatusLine.js';
import {
  DEFAULT_OPERATION,
  IDLE_STATUS_LINE,
  statusLineElapsedMs,
  statusLineOperation,
  statusLineReduce,
  type StatusLineEvent,
  type StatusLineState,
} from '../src/turnStatus.js';

function run(events: StatusLineEvent[], from: StatusLineState = IDLE_STATUS_LINE): StatusLineState {
  return events.reduce(statusLineReduce, from);
}

const TURN_START = 1_000_000;

function started(): StatusLineState {
  return statusLineReduce(IDLE_STATUS_LINE, {
    type: 'status',
    status: 'running',
    now: TURN_START,
  });
}

describe('status line state machine', () => {
  it('starts a turn on the transition into running and times it from there', () => {
    const state = started();
    expect(state.running).toBe(true);
    expect(statusLineElapsedMs(state, TURN_START + 3_000)).toBe(3_000);
    expect(statusLineOperation(state)).toBe(DEFAULT_OPERATION);
  });

  it('keeps the original start time while the same turn keeps running', () => {
    const state = statusLineReduce(started(), {
      type: 'status',
      status: 'running',
      now: TURN_START + 5_000,
    });
    expect(statusLineElapsedMs(state, TURN_START + 6_000)).toBe(6_000);
  });

  it('goes quiet as soon as the turn leaves running', () => {
    for (const status of ['idle', 'needs-input', 'done', 'error', 'unknown'] as const) {
      const state = run([
        { type: 'status', status: 'running', now: TURN_START },
        { type: 'append', item: { kind: 'tool', id: 't1', name: 'Bash', input: {}, status: 'pending' } },
        { type: 'status', status, now: TURN_START + 1_000 },
      ]);
      expect(state).toEqual(IDLE_STATUS_LINE);
      expect(statusLineElapsedMs(state, TURN_START + 2_000)).toBeUndefined();
    }
  });

  it('names the tool a turn just started, argument and all', () => {
    const state = statusLineReduce(started(), {
      type: 'append',
      item: {
        kind: 'tool',
        id: 't1',
        name: 'Bash',
        input: { command: 'pnpm -r test' },
        status: 'pending',
      },
    });
    expect(statusLineOperation(state)).toBe('Bash pnpm -r test');
  });

  it('clears the operation when that call returns, and only that call', () => {
    const first: ChatItem = { kind: 'tool', id: 't1', name: 'Grep', input: {}, status: 'pending' };
    const second: ChatItem = { kind: 'tool', id: 't2', name: 'Read', input: {}, status: 'pending' };
    const state = run(
      [
        { type: 'append', item: first },
        { type: 'append', item: second },
        // The first call returning late must not wipe the newer operation.
        { type: 'replace', item: { ...first, status: 'ok' } as ChatItem },
      ],
      started(),
    );
    expect(statusLineOperation(state)).toBe('Read');

    const settled = statusLineReduce(state, {
      type: 'replace',
      item: { ...second, status: 'ok' } as ChatItem,
    });
    expect(statusLineOperation(settled)).toBe(DEFAULT_OPERATION);
  });

  it('reads a delegation and the streamed reply off the item stream', () => {
    const delegating = statusLineReduce(started(), {
      type: 'append',
      item: {
        kind: 'subagent',
        id: 's1',
        agentType: 'Explore',
        description: 'map the reducer',
        status: 'pending',
        items: [],
      },
    });
    expect(statusLineOperation(delegating)).toBe('Delegating: map the reducer');

    expect(statusLineOperation(statusLineReduce(started(), { type: 'delta', channel: 'text' }))).toBe(
      'Responding',
    );
    expect(
      statusLineOperation(statusLineReduce(started(), { type: 'delta', channel: 'thinking' })),
    ).toBe('Thinking');
  });

  it('lets a running task outrank the main stream, and steps back when it settles', () => {
    const task: TaskSummary = {
      taskId: 'agent-1',
      kind: 'subagent',
      label: 'Explore',
      state: 'running',
      lastToolName: 'Grep',
    };
    const state = run(
      [
        { type: 'append', item: { kind: 'tool', id: 't1', name: 'Read', input: {}, status: 'pending' } },
        { type: 'tasks', tasks: [task] },
      ],
      started(),
    );
    expect(statusLineOperation(state)).toBe('Explore: Grep');

    // `detail` is the finer-grained description, so it wins over the tool name.
    const detailed = statusLineReduce(state, {
      type: 'tasks',
      tasks: [{ ...task, detail: 'reading reduce.ts' }],
    });
    expect(statusLineOperation(detailed)).toBe('Explore: reading reduce.ts');

    const counted = statusLineReduce(detailed, {
      type: 'tasks',
      tasks: [task, { ...task, taskId: 'agent-2' }],
    });
    expect(statusLineOperation(counted)).toBe('Explore: Grep +1');

    const settledTask = statusLineReduce(counted, {
      type: 'tasks',
      tasks: [{ ...task, state: 'ok' }],
    });
    expect(statusLineOperation(settledTask)).toBe('Read');

    // No runner attached at all reports no task operation either.
    expect(statusLineOperation(statusLineReduce(counted, { type: 'tasks', tasks: undefined }))).toBe(
      'Read',
    );
  });

  it('ignores stream events while no turn is running', () => {
    const state = statusLineReduce(IDLE_STATUS_LINE, {
      type: 'append',
      item: { kind: 'tool', id: 't1', name: 'Bash', input: {}, status: 'pending' },
    });
    expect(state).toEqual(IDLE_STATUS_LINE);
  });
});

describe('StatusLine', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders nothing while no turn is running', () => {
    const { container } = render(<StatusLine state={IDLE_STATUS_LINE} />);
    expect(container.querySelector('.status-line')).toBeNull();
  });

  it('shows a live dot, the operation, and the elapsed reading', () => {
    vi.useFakeTimers();
    vi.setSystemTime(TURN_START + 14_000);
    const state: StatusLineState = { running: true, startedAt: TURN_START, operation: 'Grep foo' };
    const { container } = render(<StatusLine state={state} />);
    expect(container.querySelector('.status-pulse')).not.toBeNull();
    expect(container.querySelector('.status-operation')?.textContent).toBe('Grep foo');
    expect(container.querySelector('.status-elapsed')?.textContent).toBe('14s');
  });

  it('advances the elapsed reading as the turn runs', () => {
    vi.useFakeTimers();
    vi.setSystemTime(TURN_START);
    const state: StatusLineState = { running: true, startedAt: TURN_START };
    const { container } = render(<StatusLine state={state} />);
    expect(container.querySelector('.status-operation')?.textContent).toBe(DEFAULT_OPERATION);
    // Fake timers move the clock as they fire, so three ticks are three seconds.
    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(container.querySelector('.status-elapsed')?.textContent).toBe('3s');
  });
});
