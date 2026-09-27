// The SDK fails closed on Query.interrupt(): without perTaskStopAffordance
// declared, an interrupt kills every running background task/subagent, not
// just the current turn. These tests pin the declaration itself, and check
// that stop() -- which must still end everything, since it is the documented
// way to kill a spared background task -- stops each running task explicitly
// rather than relying on interrupt() to do it.

import { describe, expect, it, vi } from 'vitest';

import type { RunnerEvents } from '../src/runners/runner.js';

const queryCalls: Array<{ options: Record<string, unknown> }> = [];
const stopTaskCalls: string[] = [];
const callOrder: string[] = [];
let interruptCalls = 0;
let stopTaskShouldHang = false;

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    query: (args: { options: Record<string, unknown> }) => {
      queryCalls.push(args);
      let finish!: () => void;
      const finished = new Promise<void>((resolve) => { finish = resolve; });
      return {
        async interrupt() {
          interruptCalls += 1;
          callOrder.push('interrupt');
          finish();
        },
        async stopTask(taskId: string) {
          stopTaskCalls.push(taskId);
          callOrder.push(`stopTask:${taskId}`);
          // A hung/wedged CLI never resolves this control request; stop()
          // must bound the wait rather than hang on it.
          if (stopTaskShouldHang) return new Promise<void>(() => {});
        },
        async *[Symbol.asyncIterator]() { await finished; },
      };
    },
  };
});

const { ClaudeSdkRunner } = await import('../src/runners/claude-sdk.js');

const noopEvents: RunnerEvents = {
  onStatus: () => {},
  onDelta: () => {},
  onPermissionRequest: () => {},
  onPermissionResolved: () => {},
};

/** Feeds one task_started event per id, the same way live subagents announce themselves. */
async function feedRunningTasks(runner: unknown, taskIds: string[]): Promise<void> {
  await (runner as { consume(h: unknown): Promise<void> }).consume({
    async *[Symbol.asyncIterator]() {
      for (const taskId of taskIds) {
        yield {
          type: 'system',
          subtype: 'task_started',
          task_id: taskId,
          description: 'background work',
          subagent_type: 'general-purpose',
        };
      }
    },
  });
}

describe('ClaudeSdkRunner perTaskStopAffordance', () => {
  it('declares perTaskStopAffordance so interrupt spares background tasks', async () => {
    queryCalls.length = 0;
    const runner = new ClaudeSdkRunner(noopEvents);
    await runner.start({ sessionId: 'affordance-session', cwd: '/tmp', fresh: true });
    expect(queryCalls[0]?.options['perTaskStopAffordance']).toBe(true);
    await runner.stop();
  });

  it('stop() explicitly stops every running task rather than relying on interrupt', async () => {
    queryCalls.length = 0;
    stopTaskCalls.length = 0;
    interruptCalls = 0;
    stopTaskShouldHang = false;
    const runner = new ClaudeSdkRunner(noopEvents);
    await runner.start({ sessionId: 'stop-session', cwd: '/tmp', fresh: true });

    await feedRunningTasks(runner, ['task-1']);
    await runner.stop();

    expect(stopTaskCalls).toContain('task-1');
    expect(interruptCalls).toBeGreaterThan(0);
  });

  it('stops every running task, not just the first', async () => {
    queryCalls.length = 0;
    stopTaskCalls.length = 0;
    interruptCalls = 0;
    stopTaskShouldHang = false;
    const runner = new ClaudeSdkRunner(noopEvents);
    await runner.start({ sessionId: 'multi-task-session', cwd: '/tmp', fresh: true });

    await feedRunningTasks(runner, ['task-1', 'task-2']);
    await runner.stop();

    expect(stopTaskCalls).toEqual(expect.arrayContaining(['task-1', 'task-2']));
  });

  it('issues stopTask before interrupt', async () => {
    queryCalls.length = 0;
    stopTaskCalls.length = 0;
    callOrder.length = 0;
    interruptCalls = 0;
    stopTaskShouldHang = false;
    const runner = new ClaudeSdkRunner(noopEvents);
    await runner.start({ sessionId: 'order-session', cwd: '/tmp', fresh: true });

    await feedRunningTasks(runner, ['task-1']);
    await runner.stop();

    expect(callOrder.indexOf('stopTask:task-1')).toBeGreaterThanOrEqual(0);
    expect(callOrder.indexOf('interrupt')).toBeGreaterThan(callOrder.indexOf('stopTask:task-1'));
  });

  it('stop() still completes and still interrupts when stopTask never resolves', async () => {
    queryCalls.length = 0;
    stopTaskCalls.length = 0;
    interruptCalls = 0;
    stopTaskShouldHang = true;
    vi.useFakeTimers();
    try {
      const runner = new ClaudeSdkRunner(noopEvents);
      await runner.start({ sessionId: 'hang-session', cwd: '/tmp', fresh: true });
      await feedRunningTasks(runner, ['task-1']);

      const stopPromise = runner.stop();
      // Past STOP_TASKS_TIMEOUT_MS (2000ms): the bounded wait must fire and
      // let stop() proceed even though stopTask above never settles.
      await vi.advanceTimersByTimeAsync(5000);
      await stopPromise;
    } finally {
      vi.useRealTimers();
    }

    expect(stopTaskCalls).toContain('task-1');
    expect(interruptCalls).toBeGreaterThan(0);
  });
});
