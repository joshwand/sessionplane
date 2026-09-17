import { describe, expect, it } from 'vitest';

import { RpcErrorCodes, type DetachedJob, type EventMap, type RpcRequestMap } from '../src/index.js';

describe('detached job protocol contract', () => {
  it('keeps job RPCs and events additive while periodic sampling stays capability-gated', () => {
    type JobMethods = Extract<keyof RpcRequestMap, `jobs.${string}`>;
    type JobEvents = Extract<keyof EventMap, `job.${string}`>;
    const methods: JobMethods[] = ['jobs.spawn', 'jobs.list', 'jobs.get', 'jobs.readOutput', 'jobs.ackOutput', 'jobs.stop', 'jobs.adopt', 'jobs.setSampling', 'jobs.sample', 'jobs.feedToSession'];
    const events: JobEvents[] = ['job.updated', 'job.removed', 'job.output'];
    const oldDaemon: RpcRequestMap['daemon.status']['result'] = { version: 'old', pid: 1 };
    const manualOnly: RpcRequestMap['daemon.status']['result'] = {
      ...oldDaemon,
      capabilities: { detachedJobs: { rpcVersion: 1, storeVersion: 1 } },
    };

    expect(methods).toHaveLength(10);
    expect(events).toHaveLength(3);
    expect(oldDaemon.capabilities).toBeUndefined();
    expect(manualOnly.capabilities?.detachedJobs?.periodicSampling).not.toBe(true);
  });

  it('keeps job errors after the task range and public job metadata free of environment values', () => {
    const job = {
      jobId: 'job-1', kind: 'adopted-process', ownership: 'observed', label: 'external',
      createdAt: '2026-09-08T00:00:00.000Z', updatedAt: '2026-09-08T00:00:00.000Z',
      provenance: { createdBy: 'user' }, state: 'unknown',
      control: { canStop: false, canOpenTerminal: false },
      output: { startCursor: '0', endCursor: '0', retainedBytes: 0, unreadBytes: 0 },
      sampling: { mode: 'off', sampledCursor: '0' },
    } satisfies DetachedJob;

    expect('env' in job).toBe(false);
    expect(job.completion).toBeUndefined();
    const optedIn: DetachedJob = { ...job, completion: { state: 'pending' } };
    expect(optedIn.completion).toEqual({ state: 'pending' });
    expect(RpcErrorCodes.TaskIdentityMismatch).toBe(-32013);
    expect([
      RpcErrorCodes.JobNotFound,
      RpcErrorCodes.JobNotControllable,
      RpcErrorCodes.JobIdentityMismatch,
      RpcErrorCodes.JobStateConflict,
      RpcErrorCodes.JobCursorInvalid,
      RpcErrorCodes.JobCursorConflict,
      RpcErrorCodes.JobOutputUnavailable,
      RpcErrorCodes.JobLimitExceeded,
      RpcErrorCodes.SamplingTargetUnavailable,
    ]).toEqual([
      -32014, -32015, -32016, -32017, -32018, -32019, -32020, -32021, -32022,
    ]);
  });
});
