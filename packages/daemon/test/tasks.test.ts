// TaskTracker against the event shapes a real CLI emits. The literals here
// were captured from a live Claude Code 2.1.229 session driven through the
// SDK on 2026-08-13, not invented: a foreground Agent call emits task_started
// with a task_id equal to its sidecar transcript's agentId, task_progress
// carrying live usage, then task_updated / task_notification when it settles.

import { describe, expect, it } from 'vitest';

import {
  MAX_TRACKED_TASKS,
  TaskTracker,
  isTaskEvent,
  type TaskEvent,
} from '../src/runners/tasks.js';

const TASK_ID = 'a44f128d479fc688e';
const TOOL_USE_ID = 'toolu_0139wpvp1DzbcAbUdAWeBhmp';

function started(overrides: Partial<TaskEvent> = {}): TaskEvent {
  return {
    subtype: 'task_started',
    task_id: TASK_ID,
    tool_use_id: TOOL_USE_ID,
    description: 'Run ten sequential bash commands',
    subagent_type: 'general-purpose',
    task_type: 'local_agent',
    ...overrides,
  } as TaskEvent;
}

describe('isTaskEvent', () => {
  it('accepts the four task subtypes with an id, and nothing else', () => {
    expect(isTaskEvent({ subtype: 'task_started', task_id: TASK_ID })).toBe(true);
    expect(isTaskEvent({ subtype: 'task_progress', task_id: TASK_ID })).toBe(true);
    expect(isTaskEvent({ subtype: 'task_updated', task_id: TASK_ID })).toBe(true);
    expect(isTaskEvent({ subtype: 'task_notification', task_id: TASK_ID })).toBe(true);
    expect(isTaskEvent({ subtype: 'background_tasks_changed', task_id: TASK_ID })).toBe(false);
    expect(isTaskEvent({ subtype: 'init' })).toBe(false);
    expect(isTaskEvent({})).toBe(false);
  });
});

describe('TaskTracker', () => {
  it('records a started subagent with its label, type and tool call', () => {
    const tracker = new TaskTracker(() => Date.parse('2026-08-13T04:00:00.000Z'));
    expect(tracker.apply(started())).toBe(true);
    expect(tracker.list()).toEqual([
      {
        taskId: TASK_ID,
        toolUseId: TOOL_USE_ID,
        kind: 'subagent',
        label: 'Run ten sequential bash commands',
        state: 'running',
        agentType: 'general-purpose',
        startedAt: '2026-08-13T04:00:00.000Z',
      },
    ]);
  });

  it('classifies a task with no subagent type as a tool run', () => {
    const tracker = new TaskTracker();
    tracker.apply({
      subtype: 'task_started',
      task_id: 'shell-1',
      description: 'npm run build',
      task_type: 'shell',
    });
    expect(tracker.list()[0]?.kind).toBe('tool-run');
  });

  it('ignores the CLI housekeeping tasks nobody delegated', () => {
    const tracker = new TaskTracker();
    expect(tracker.apply(started({ skip_transcript: true } as Partial<TaskEvent>))).toBe(false);
    expect(tracker.list()).toEqual([]);
  });

  it('folds live progress into metrics without overwriting the label', () => {
    const tracker = new TaskTracker();
    tracker.apply(started());
    const changed = tracker.apply({
      subtype: 'task_progress',
      task_id: TASK_ID,
      tool_use_id: TOOL_USE_ID,
      description: 'Running Run fifth echo command',
      subagent_type: 'general-purpose',
      usage: { total_tokens: 12674, tool_uses: 5, duration_ms: 10805 },
      last_tool_name: 'Bash',
    });
    expect(changed).toBe(true);
    const task = tracker.list()[0];
    expect(task?.label).toBe('Run ten sequential bash commands');
    expect(task?.detail).toBe('Running Run fifth echo command');
    expect(task?.stepCount).toBe(5);
    expect(task?.tokens).toBe(12674);
    expect(task?.elapsedMs).toBe(10805);
    expect(task?.lastToolName).toBe('Bash');
  });

  it('reports no change when an event repeats what it already knows', () => {
    const tracker = new TaskTracker();
    tracker.apply(started());
    expect(tracker.apply(started())).toBe(false);
    const progress: TaskEvent = {
      subtype: 'task_progress',
      task_id: TASK_ID,
      usage: { total_tokens: 100, tool_uses: 1, duration_ms: 500 },
    };
    expect(tracker.apply(progress)).toBe(true);
    expect(tracker.apply(progress)).toBe(false);
  });

  it('never lets a stale usage report walk a counter backwards', () => {
    const tracker = new TaskTracker();
    tracker.apply(started());
    tracker.apply({
      subtype: 'task_progress',
      task_id: TASK_ID,
      usage: { total_tokens: 500, tool_uses: 5, duration_ms: 9000 },
    });
    tracker.apply({
      subtype: 'task_progress',
      task_id: TASK_ID,
      usage: { total_tokens: 100, tool_uses: 2, duration_ms: 3000 },
    });
    const task = tracker.list()[0];
    expect(task?.stepCount).toBe(5);
    expect(task?.tokens).toBe(500);
    expect(task?.elapsedMs).toBe(9000);
  });

  it('tracks a task first seen through progress, with no start event', () => {
    // A client attaching mid-turn misses the bookend but still sees progress.
    const tracker = new TaskTracker();
    expect(
      tracker.apply({
        subtype: 'task_progress',
        task_id: 'late',
        description: 'already going',
        subagent_type: 'Explore',
        usage: { tool_uses: 3 },
      }),
    ).toBe(true);
    const task = tracker.list()[0];
    expect(task?.kind).toBe('subagent');
    expect(task?.state).toBe('running');
    expect(task?.stepCount).toBe(3);
  });

  it('maps a killed task to stopped, not to an error', () => {
    const tracker = new TaskTracker();
    tracker.apply(started());
    expect(
      tracker.apply({
        subtype: 'task_updated',
        task_id: TASK_ID,
        patch: { status: 'killed', end_time: 1786610354103 },
      } as TaskEvent),
    ).toBe(true);
    expect(tracker.list()[0]?.state).toBe('stopped');
    expect(tracker.isRunning(TASK_ID)).toBe(false);
  });

  it('keeps a paused task running, because it is still the session to finish', () => {
    const tracker = new TaskTracker();
    tracker.apply(started());
    tracker.apply({ subtype: 'task_updated', task_id: TASK_ID, patch: { status: 'paused' } });
    expect(tracker.list()[0]?.state).toBe('running');
  });

  it('settles a task on its notification and banks the final usage', () => {
    const tracker = new TaskTracker();
    tracker.apply(started());
    expect(
      tracker.apply({
        subtype: 'task_notification',
        task_id: TASK_ID,
        tool_use_id: TOOL_USE_ID,
        status: 'completed',
        summary: 'Run ten sequential bash commands',
        usage: { total_tokens: 20000, tool_uses: 10, duration_ms: 30000 },
      }),
    ).toBe(true);
    const task = tracker.list()[0];
    expect(task?.state).toBe('ok');
    expect(task?.stepCount).toBe(10);
  });

  it('maps a failed notification to an error', () => {
    const tracker = new TaskTracker();
    tracker.apply(started());
    tracker.apply({ subtype: 'task_notification', task_id: TASK_ID, status: 'failed' });
    expect(tracker.list()[0]?.state).toBe('error');
  });

  it('ignores events for tasks it never tracked', () => {
    const tracker = new TaskTracker();
    expect(
      tracker.apply({ subtype: 'task_updated', task_id: 'unknown', patch: { status: 'killed' } }),
    ).toBe(false);
    expect(
      tracker.apply({ subtype: 'task_notification', task_id: 'unknown', status: 'completed' }),
    ).toBe(false);
    expect(tracker.list()).toEqual([]);
  });

  it('only reports a task as running until it settles', () => {
    const tracker = new TaskTracker();
    expect(tracker.isRunning(TASK_ID)).toBe(false);
    tracker.apply(started());
    expect(tracker.isRunning(TASK_ID)).toBe(true);
    tracker.apply({ subtype: 'task_notification', task_id: TASK_ID, status: 'completed' });
    expect(tracker.isRunning(TASK_ID)).toBe(false);
    expect(tracker.has(TASK_ID)).toBe(true);
  });

  it('drops the oldest settled tasks past the cap but keeps every running one', () => {
    const tracker = new TaskTracker();
    const total = MAX_TRACKED_TASKS + 5;
    for (let i = 0; i < total; i += 1) {
      tracker.apply(started({ task_id: `task-${i}`, tool_use_id: `toolu-${i}` } as Partial<TaskEvent>));
    }
    // Everything is running, so nothing may be evicted even over the cap.
    expect(tracker.list()).toHaveLength(total);
    for (let i = 0; i < total; i += 1) {
      tracker.apply({ subtype: 'task_notification', task_id: `task-${i}`, status: 'completed' });
    }
    expect(tracker.list()).toHaveLength(MAX_TRACKED_TASKS);
    // The survivors are the newest, so the oldest ids are the ones gone.
    expect(tracker.has('task-0')).toBe(false);
    expect(tracker.has(`task-${total - 1}`)).toBe(true);
  });

  it('forgets everything on reset, because task ids belong to one CLI process', () => {
    const tracker = new TaskTracker();
    tracker.apply(started());
    tracker.reset();
    expect(tracker.list()).toEqual([]);
    expect(tracker.has(TASK_ID)).toBe(false);
  });

  it('hands out copies, so a held snapshot cannot mutate underneath a client', () => {
    const tracker = new TaskTracker();
    tracker.apply(started());
    const snapshot = tracker.list();
    tracker.apply({
      subtype: 'task_progress',
      task_id: TASK_ID,
      usage: { tool_uses: 7 },
    });
    expect(snapshot[0]?.stepCount).toBeUndefined();
    expect(tracker.list()[0]?.stepCount).toBe(7);
  });
});

// The ways a row went wrong before: housekeeping tasks that came back through
// a later event, events with no usable id, and the orderings that left a task
// spinning for the rest of the session.
describe('TaskTracker ordering and identity', () => {
  it('keeps a housekeeping task filtered when its later events omit the flag', () => {
    const tracker = new TaskTracker();
    expect(
      tracker.apply({
        subtype: 'task_started',
        task_id: 'acompact-1',
        description: 'compacting',
        skip_transcript: true,
      } as TaskEvent),
    ).toBe(false);
    // The substrate stamps skip_transcript on the start and not on the rest.
    expect(tracker.apply({ subtype: 'task_progress', task_id: 'acompact-1' })).toBe(false);
    expect(
      tracker.apply({
        subtype: 'task_updated',
        task_id: 'acompact-1',
        patch: { status: 'running' },
      }),
    ).toBe(false);
    expect(
      tracker.apply({ subtype: 'task_notification', task_id: 'acompact-1', status: 'completed' }),
    ).toBe(false);
    expect(tracker.list()).toEqual([]);
  });

  it('still settles a tracked task whose completion carries the housekeeping flag', () => {
    const tracker = new TaskTracker();
    tracker.apply(started());
    expect(
      tracker.apply({
        subtype: 'task_notification',
        task_id: TASK_ID,
        status: 'completed',
        skip_transcript: true,
      }),
    ).toBe(true);
    expect(tracker.list()[0]?.state).toBe('ok');
  });

  it('refuses task events with no usable id, at the boundary and at the fold', () => {
    expect(isTaskEvent({ subtype: 'task_started' })).toBe(false);
    expect(isTaskEvent({ subtype: 'task_started', task_id: '' })).toBe(false);
    expect(isTaskEvent({ subtype: 'task_started', task_id: 42 })).toBe(false);
    expect(isTaskEvent({ subtype: 'task_started', task_id: 'x' })).toBe(true);

    const tracker = new TaskTracker();
    expect(
      tracker.apply({ subtype: 'task_started', description: 'nameless' } as unknown as TaskEvent),
    ).toBe(false);
    expect(tracker.apply({ subtype: 'task_progress', task_id: '' } as TaskEvent)).toBe(false);
    expect(tracker.list()).toEqual([]);
  });

  it('settles a task whose notification overtook its own start event', () => {
    const tracker = new TaskTracker();
    expect(
      tracker.apply({ subtype: 'task_notification', task_id: TASK_ID, status: 'completed' }),
    ).toBe(false);
    expect(tracker.apply(started())).toBe(true);
    expect(tracker.list()[0]?.state).toBe('ok');
    expect(tracker.isRunning(TASK_ID)).toBe(false);
  });

  it('settles a task whose terminal update overtook the progress that created it', () => {
    const tracker = new TaskTracker();
    tracker.apply({ subtype: 'task_updated', task_id: 'late', patch: { status: 'failed' } });
    tracker.apply({ subtype: 'task_progress', task_id: 'late', description: 'working' });
    expect(tracker.list()[0]?.state).toBe('error');
  });

  it('starts a settled task over when the substrate reuses its id', () => {
    const tracker = new TaskTracker();
    tracker.apply(started());
    tracker.apply({ subtype: 'task_notification', task_id: TASK_ID, status: 'completed' });
    expect(tracker.apply(started({ description: 'second run' } as Partial<TaskEvent>))).toBe(true);
    const task = tracker.list()[0];
    expect(task?.label).toBe('second run');
    expect(task?.state).toBe('running');
    expect(tracker.isRunning(TASK_ID)).toBe(true);
    expect(tracker.list()).toHaveLength(1);
  });

  it('does not revive a settled task on a late running update', () => {
    const tracker = new TaskTracker();
    tracker.apply(started());
    tracker.apply({ subtype: 'task_notification', task_id: TASK_ID, status: 'completed' });
    for (const status of ['running', 'pending', 'paused'] as const) {
      expect(tracker.apply({ subtype: 'task_updated', task_id: TASK_ID, patch: { status } })).toBe(
        false,
      );
      expect(tracker.list()[0]?.state).toBe('ok');
    }
  });

  it('settles only an explicitly foreground task when its parent turn ends', () => {
    const tracker = new TaskTracker();
    tracker.apply(started({ is_backgrounded: false } as Partial<TaskEvent>));
    tracker.apply(started({ task_id: 'background', is_backgrounded: true } as Partial<TaskEvent>));
    tracker.apply(started({ task_id: 'unknown' } as Partial<TaskEvent>));
    expect(tracker.settleForegroundRunning()).toBe(true);
    expect(tracker.list().map((task) => task.state)).toEqual(['stopped', 'running', 'running']);
    expect(tracker.settleForegroundRunning()).toBe(false);
  });

  it('preserves a task moved to the background before its parent turn ends', () => {
    const tracker = new TaskTracker();
    tracker.apply(started({ is_backgrounded: false } as Partial<TaskEvent>));
    tracker.apply({ subtype: 'task_updated', task_id: TASK_ID, patch: { is_backgrounded: true } });
    expect(tracker.settleForegroundRunning()).toBe(false);
    expect(tracker.list()[0]?.state).toBe('running');
    tracker.apply({ subtype: 'task_notification', task_id: TASK_ID, status: 'completed' });
    expect(tracker.list()[0]?.state).toBe('ok');
  });

  it('revives a provisional foreground settlement when a late background fact arrives', () => {
    const tracker = new TaskTracker();
    tracker.apply(started({ is_backgrounded: false } as Partial<TaskEvent>));
    tracker.settleForegroundRunning();
    tracker.apply({ subtype: 'task_updated', task_id: TASK_ID, patch: { is_backgrounded: true } });
    expect(tracker.list()[0]?.state).toBe('running');
  });

  it.each([
    { name: 'stopped notification', event: { subtype: 'task_notification', task_id: TASK_ID, status: 'stopped' } },
    { name: 'killed update', event: { subtype: 'task_updated', task_id: TASK_ID, patch: { status: 'killed', is_backgrounded: true } } },
  ])('does not revive a task after an authoritative $name', ({ event }) => {
    const tracker = new TaskTracker();
    tracker.apply(started({ is_backgrounded: false } as Partial<TaskEvent>));
    tracker.settleForegroundRunning();
    tracker.apply(event as TaskEvent);
    tracker.apply({ subtype: 'task_updated', task_id: TASK_ID, patch: { is_backgrounded: true } });
    expect(tracker.list()[0]?.state).toBe('stopped');
  });

  it('keeps an out-of-order background registration and clears it for a reused id', () => {
    const tracker = new TaskTracker();
    tracker.apply({ subtype: 'task_updated', task_id: TASK_ID, patch: { is_backgrounded: true } });
    tracker.apply(started());
    expect(tracker.settleForegroundRunning()).toBe(false);
    tracker.apply({ subtype: 'task_notification', task_id: TASK_ID, status: 'completed' });
    tracker.apply(started({ description: 'reused id' } as Partial<TaskEvent>));
    expect(tracker.settleForegroundRunning()).toBe(false);
    expect(tracker.list()[0]).toMatchObject({ label: 'reused id', state: 'running' });
  });
});
