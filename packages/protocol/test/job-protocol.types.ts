// This fixture is compiled by `pnpm --filter @sessionplane/protocol test`.
// It covers the additive detached-job surface without requiring a daemon.
import type { DetachedJob, EventMap, RpcRequestMap, TaskNode } from '../src/index.js';

const taskRef = { rootSessionId: 'root-session', taskKey: 'provider:owner:child' };

const job: DetachedJob = {
  jobId: 'job-1',
  kind: 'watcher',
  ownership: 'managed',
  label: 'watch fixtures',
  command: { executable: 'pnpm', args: ['test'], display: 'pnpm test' },
  cwd: '/work',
  createdAt: '2026-09-08T00:00:00.000Z',
  updatedAt: '2026-09-08T00:01:00.000Z',
  provenance: {
    createdBy: 'agent',
    sessionId: 'root-session',
    task: taskRef,
  },
  process: { pid: 42, procStart: 'opaque-process-start', verifiedAt: '2026-09-08T00:01:00.000Z' },
  state: 'running',
  control: { canStop: true, canOpenTerminal: true },
  output: {
    startCursor: 'cursor-0',
    endCursor: 'cursor-9',
    retainedBytes: 9,
    unreadBytes: 9,
  },
  sampling: { mode: 'manual', targetSessionId: 'root-session', sampledCursor: 'cursor-0' },
};

// @ts-expect-error DetachedJob public metadata never exposes launch environment values.
const invalidPublicJob: DetachedJob = { ...job, env: { SECRET: 'never-public' } };

// @ts-expect-error Public command metadata never exposes environment values.
const invalidPublicCommand: NonNullable<DetachedJob['command']> = { ...job.command!, env: { SECRET: 'never-public' } };

const adoptedJob: DetachedJob = {
  ...job,
  jobId: 'job-2',
  kind: 'adopted-process',
  ownership: 'observed',
  label: 'external watcher',
  control: { canStop: false, canOpenTerminal: false },
};

const requests = {
  'jobs.spawn': {
    params: {
      kind: 'shell',
      label: 'run fixtures',
      command: { executable: 'pnpm', args: ['test'], shell: false },
      cwd: '/work',
      env: { TEST_ONLY: 'allowed-at-launch' },
      provenance: { sessionId: 'root-session', turnId: 'turn-1', task: taskRef },
    },
    result: { job },
  },
  'jobs.list': { params: { states: ['running'], sessionId: 'root-session', includeTerminal: false }, result: { jobs: [job], snapshotRevision: '1' } },
  'jobs.get': { params: { jobId: job.jobId }, result: { job } },
  'jobs.readOutput': {
    params: { jobId: job.jobId, after: 'cursor-0', before: 'cursor-9', maxBytes: 64, maxLines: 4 },
    result: { jobId: job.jobId, chunks: [{ stream: 'stdout', text: 'ready', start: 'cursor-0', end: 'cursor-5', at: job.updatedAt }], start: 'cursor-0', end: 'cursor-5', hasMore: false, truncated: false },
  },
  'jobs.ackOutput': { params: { jobId: job.jobId, reader: { kind: 'agent', sessionId: 'root-session' }, through: 'cursor-5', expectedPrevious: 'cursor-0' }, result: { job } },
  'jobs.stop': { params: { jobId: job.jobId, force: false, expectedProcStart: 'opaque-process-start' }, result: { accepted: true, job } },
  'jobs.adopt': { params: { pid: 91, procStart: 'other-start', label: 'external watcher', logPath: '/work/external.log', provenance: { task: taskRef } }, result: { job: adoptedJob } },
  'jobs.setSampling': { params: { jobId: job.jobId, mode: 'manual', targetSessionId: 'root-session', intervalMs: 60_000 }, result: { job } },
  'jobs.sample': { params: { jobId: job.jobId, targetSessionId: 'root-session', instruction: 'inspect output', through: 'cursor-5' }, result: { accepted: true, deliveredThrough: 'cursor-5', queued: true, job } },
  'jobs.feedToSession': { params: { jobId: job.jobId, sessionId: 'root-session', after: 'cursor-0', through: 'cursor-5', instruction: 'inspect output', ack: true }, result: { accepted: true, deliveredThrough: 'cursor-5', queued: true, job } },
} satisfies Pick<RpcRequestMap, 'jobs.spawn' | 'jobs.list' | 'jobs.get' | 'jobs.readOutput' | 'jobs.ackOutput' | 'jobs.stop' | 'jobs.adopt' | 'jobs.setSampling' | 'jobs.sample' | 'jobs.feedToSession'>;

const events = {
  'job.updated': { job, revision: '2' },
  'job.removed': { jobId: job.jobId, revision: '3' },
  'job.output': { jobId: job.jobId, start: 'cursor-0', end: 'cursor-5', bytes: 5, lines: 1, at: job.updatedAt, revision: '4' },
} satisfies Pick<EventMap, 'job.updated' | 'job.removed' | 'job.output'>;

const oldDaemon: RpcRequestMap['daemon.status']['result'] = { version: 'old', pid: 1 };
const manualOnlyDaemon: RpcRequestMap['daemon.status']['result'] = {
  ...oldDaemon,
  capabilities: { detachedJobs: { rpcVersion: 1, storeVersion: 1 } },
};
const periodicDaemon: RpcRequestMap['daemon.status']['result'] = {
  ...manualOnlyDaemon,
  capabilities: { detachedJobs: { rpcVersion: 1, storeVersion: 1, periodicSampling: true } },
};

// Job ids never occupy TaskRef/TaskNode identity or task-tree events.
// @ts-expect-error jobs.get accepts a job id, never a TaskRef.
const invalidJobRequest: RpcRequestMap['jobs.get']['params'] = { ref: taskRef };
// @ts-expect-error tasks.get accepts a TaskRef, never a job id.
const invalidTaskRequest: RpcRequestMap['tasks.get']['params'] = { jobId: job.jobId };
// @ts-expect-error job.output invalidates a range and cannot carry raw text.
const invalidOutputEvent: EventMap['job.output'] = { jobId: job.jobId, start: 'cursor-0', end: 'cursor-5', bytes: 5, at: job.updatedAt, revision: '5', text: 'raw output is read separately' };
declare const task: TaskNode;
void task.ref.taskKey;
void invalidPublicJob;
void invalidPublicCommand;
void invalidJobRequest;
void invalidTaskRequest;
void invalidOutputEvent;
void requests;
void events;
void oldDaemon;
void manualOnlyDaemon;
void periodicDaemon;
