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
let interruptCalls = 0;

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    query: (args: { options: Record<string, unknown> }) => {
      queryCalls.push(args);
      let finish!: () => void;
      const finished = new Promise<void>((resolve) => { finish = resolve; });
      return {
        async interrupt() { interruptCalls += 1; finish(); },
        async stopTask(taskId: string) { stopTaskCalls.push(taskId); },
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
    const runner = new ClaudeSdkRunner(noopEvents);
    await runner.start({ sessionId: 'stop-session', cwd: '/tmp', fresh: true });

    // Feed a task_started event so the tracker holds one running task, the
    // same way a live subagent would announce itself mid-turn.
    await (
      runner as unknown as { consume(h: unknown): Promise<void> }
    ).consume({
      async *[Symbol.asyncIterator]() {
        yield {
          type: 'system',
          subtype: 'task_started',
          task_id: 'task-1',
          description: 'background work',
          subagent_type: 'general-purpose',
        };
      },
    });

    await runner.stop();

    expect(stopTaskCalls).toContain('task-1');
    expect(interruptCalls).toBeGreaterThan(0);
  });
});
