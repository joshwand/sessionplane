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
  it('accepts the four task subtypes and nothing else', () => {
    expect(isTaskEvent({ subtype: 'task_started' })).toBe(true);
    expect(isTaskEvent({ subtype: 'task_progress' })).toBe(true);
    expect(isTaskEvent({ subtype: 'task_updated' })).toBe(true);
    expect(isTaskEvent({ subtype: 'task_notification' })).toBe(true);
    expect(isTaskEvent({ subtype: 'background_tasks_changed' })).toBe(false);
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
