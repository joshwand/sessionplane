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
import type { TaskSummary } from '@vsagent/protocol';

const TASK_ID = 'a44f128d479fc688e';

/** A result message with the fields the runner reads off a finished turn. */
const RESULT_MESSAGE = {
  type: 'result',
  subtype: 'success',
  usage: {},
  modelUsage: {},
};

/** A runner wired to collect every task list it publishes. */
function collectingRunner(): { runner: ClaudeSdkRunner; published: TaskSummary[][] } {
  const published: TaskSummary[][] = [];
  const events: RunnerEvents = {
    onStatus: () => {},
    onDelta: () => {},
    onPermissionRequest: () => {},
    onPermissionResolved: () => {},
    onTasksChanged: (tasks) => published.push(tasks),
  };
  const runner = new ClaudeSdkRunner(events);
  return { runner, published };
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

describe('ClaudeSdkRunner task events', () => {
  it('settles a task still running when the turn ends', async () => {
    const { runner, published } = collectingRunner();
    await consume(runner, [
      {
        type: 'system',
        subtype: 'task_started',
        task_id: TASK_ID,
        description: 'Run ten sequential bash commands',
        subagent_type: 'general-purpose',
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
