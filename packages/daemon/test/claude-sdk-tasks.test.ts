// What the runner's consume loop does with the substrate's task events: which
// ones reach the tracker at all, and what a finished turn does to the tasks
// still marked running when it ends.
//
// The loop is driven directly with a hand-fed message stream rather than a
// live CLI, so the orderings under test (an event with no id, a turn ending
// with a subagent still running) can be produced on demand.

import { describe, expect, it } from 'vitest';

import { ClaudeSdkRunner } from '../src/runners/claude-sdk.js';
import type { RunnerEvents } from '../src/runners/runner.js';
import type { RunnerStatus } from '../src/runners/runner.js';
import type { TaskSummary } from '@sessionplane/protocol';

const TASK_ID = 'a44f128d479fc688e';

/** A result message with the fields the runner reads off a finished turn. */
const RESULT_MESSAGE = {
  type: 'result',
  subtype: 'success',
  usage: {},
  modelUsage: {},
};

/** A runner wired to collect every task list and status it publishes. */
function collectingRunner(): {
  runner: ClaudeSdkRunner;
  published: TaskSummary[][];
  statuses: RunnerStatus[];
} {
  const published: TaskSummary[][] = [];
  const statuses: RunnerStatus[] = [];
  const events: RunnerEvents = {
    onStatus: (status) => statuses.push(status),
    onDelta: () => {},
    onPermissionRequest: () => {},
    onPermissionResolved: () => {},
    onTasksChanged: (tasks) => published.push(tasks),
  };
  const runner = new ClaudeSdkRunner(events);
  return { runner, published, statuses };
}

async function consume(runner: ClaudeSdkRunner, messages: unknown[]): Promise<void> {
  const handle = {
    async *[Symbol.asyncIterator]() {
      for (const message of messages) yield message;
    },
  };
  await (
    runner as unknown as { consume: (h: unknown) => Promise<void> }
  ).consume(handle);
}

/**
 * Feeds messages one at a time, sampling runner state right after each is
 * processed, all within a single consume() call — the loop only reaches
 * 'exited' once the iterable itself ends, and a real query() only ends when
 * the process does. Splitting a scenario across several consume() calls
 * would hit that exit between them and mask the status this test is
 * checking.
 *
 * The sampling callback only records values; it must not assert. consume()
 * wraps its whole for-await loop, including the calls back into this
 * generator, in a try/catch that turns any thrown error into an 'error'
 * status rather than letting it propagate — an assertion failure inside the
 * callback would be swallowed there instead of failing the test.
 */
async function consumeStepwise(
  runner: ClaudeSdkRunner,
  steps: Array<{ message: unknown; sample: () => void | Promise<void> }>,
): Promise<void> {
  const handle = {
    async *[Symbol.asyncIterator]() {
      for (const step of steps) {
        yield step.message;
        // Let the loop's await on this yielded value settle before sampling
        // runner state, same as it would between two messages from a live
        // process.
        await Promise.resolve();
        await step.sample();
      }
    },
  };
  await (
    runner as unknown as { consume: (h: unknown) => Promise<void> }
  ).consume(handle);
}

describe('ClaudeSdkRunner task events', () => {
  it('settles an explicitly foreground task when the turn ends', async () => {
    const { runner, published } = collectingRunner();
    await consume(runner, [
      {
        type: 'system',
        subtype: 'task_started',
        task_id: TASK_ID,
        description: 'Run ten sequential bash commands',
        subagent_type: 'general-purpose',
        is_backgrounded: false,
      },
      RESULT_MESSAGE,
    ]);
    expect(published).toHaveLength(2);
    expect(published[0]?.[0]?.state).toBe('running');
    // A foreground subagent cannot outlive its turn, so a row still spinning
    // when the result lands is settled rather than left to spin forever.
    expect(published[1]?.[0]?.state).toBe('stopped');
    expect(runner.tasks()[0]?.state).toBe('stopped');
  });

  it.each([
    { kind: 'subagent', taskType: 'local_agent', isBackgrounded: true },
    { kind: 'tool-run', taskType: 'local_bash', isBackgrounded: undefined },
  ])('keeps quiet $kind work running across a result and interrupt until its terminal event', async ({ taskType, isBackgrounded }) => {
    const { runner, published, statuses } = collectingRunner();
    const snapshots: Array<{ status: RunnerStatus; turnActive: boolean; taskState: string | undefined }> = [];
    const sample = (): void => {
      snapshots.push({ status: runner.status, turnActive: runner.turnActive, taskState: published.at(-1)?.[0]?.state });
    };
    await consumeStepwise(runner, [
      {
        message: {
          type: 'system',
          subtype: 'task_started',
          task_id: TASK_ID,
          description: 'Run ten sequential bash commands',
          ...(taskType === 'local_agent' ? { subagent_type: 'general-purpose' } : {}),
          task_type: taskType,
          ...(isBackgrounded === undefined ? {} : { is_backgrounded: isBackgrounded }),
        },
        sample,
      },
      // The result closes its parent turn but a quiet background task remains live.
      { message: RESULT_MESSAGE, sample },
      {
        message: { type: 'system', subtype: 'task_progress', task_id: TASK_ID },
        sample: async () => {
          await runner.interrupt();
          sample();
        },
      },
      // When the subagent genuinely finishes, the getter falls back to the
      // real stored status on its own.
      {
        message: {
          type: 'system',
          subtype: 'task_notification',
          task_id: TASK_ID,
          status: 'completed',
        },
        sample,
      },
    ]);

    expect(snapshots).toHaveLength(4);
    // No start() call in this test, so the stored status is still its
    // pre-attach default until the result message below sets it to 'idle'.
    expect(snapshots[0]).toEqual({ status: 'starting', turnActive: false, taskState: 'running' });
    expect(snapshots[1]).toEqual({ status: 'running', turnActive: false, taskState: 'running' });
    expect(snapshots[2]).toEqual({ status: 'running', turnActive: false, taskState: 'running' });
    expect(snapshots[3]).toEqual({ status: 'idle', turnActive: false, taskState: 'ok' });
    // No onStatus event fires for the elevation itself — only the getter
    // reflects it. The daemon's onTasksChanged handler re-reads the getter
    // fresh instead (see server.ts publishRunnerFacts). The final 'exited' is
    // this test's iterable running out, standing in for the process ending.
    expect(statuses).toEqual(['idle', 'exited']);
  });

  it('publishes nothing for a task event with no id', async () => {
    const { runner, published } = collectingRunner();
    await consume(runner, [
      { type: 'system', subtype: 'task_started', description: 'nameless' },
      { type: 'system', subtype: 'task_progress' },
    ]);
    expect(published).toEqual([]);
    expect(runner.tasks()).toEqual([]);
  });

  it('publishes nothing for the CLI housekeeping it runs for itself', async () => {
    const { runner, published } = collectingRunner();
    await consume(runner, [
      {
        type: 'system',
        subtype: 'task_started',
        task_id: 'acompact-1',
        description: 'compacting',
        skip_transcript: true,
      },
      { type: 'system', subtype: 'task_progress', task_id: 'acompact-1' },
    ]);
    expect(published).toEqual([]);
    expect(runner.tasks()).toEqual([]);
  });
});
