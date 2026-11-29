import { describe, expect, it } from 'vitest';

import { RpcErrorCodes, type DetachedJob, type TaskNode, type TaskRef } from '@sessionplane/protocol';

import { ChatPanels } from '../src/chat-panel.js';
import { DaemonRpcError } from '../src/daemon-client.js';

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => { resolve = next; });
  return { promise, resolve };
};

const ref: TaskRef = { rootSessionId: 'root-session', taskKey: 'parent/worker' };

function job(sessionId = 'root-session'): DetachedJob {
  return {
    jobId: 'build-42', kind: 'shell', ownership: 'managed', label: 'build',
    createdAt: '2026-09-14T00:00:00Z', updatedAt: '2026-09-14T00:00:00Z',
    provenance: { createdBy: 'user', sessionId }, state: 'running',
    control: { canStop: true, canOpenTerminal: true },
    output: { startCursor: '100', endCursor: '250', retainedBytes: 150, unreadBytes: 50 },
    sampling: { mode: 'off', sampledCursor: '250' },
  };
}

function task(label = 'nested worker'): TaskNode {
  return {
    ref, parent: null, parentage: 'verified', summary: { taskId: 'worker', kind: 'subagent', label, state: 'running' },
    provider: 'claude', lifetime: 'background', relationToOwnerTurn: 'non-blocking', observation: 'live',
    control: { canStop: true, canOpenTranscript: true, stopScope: 'task' }, revision: '1',
  };
}

const chunk = (text: string, start = '200', end = '250') => ({
  stream: 'stdout' as const, text, start, end, at: '2026-09-14T00:00:00Z',
});

function harness(answer: (method: string, params: unknown) => Promise<unknown> | unknown) {
  const calls: { method: string; params: unknown }[] = [];
  const posted: unknown[] = [];
  const panel = { webview: { postMessage: (message: unknown) => { posted.push(message); return Promise.resolve(true); } } };
  const panels = new ChatPanels({} as never, {
    call: async (method: string, params: unknown) => {
      calls.push({ method, params });
      return answer(method, params);
    },
  } as never, () => undefined);
  (panels as any).panels.set('root-session', panel);
  return { panels, calls, posted, panel };
}

function message(panels: ChatPanels, panel: unknown, payload: unknown): Promise<void> {
  return (panels as any).onViewMessage('root-session', panel, payload);
}

function ready(panels: ChatPanels, tasks = true, jobs = true): void {
  (panels as any).workProjectionGeneration.set('root-session', 1);
  (panels as any).workProjectionResources.set('root-session', { tasks, jobs });
}

describe('background-work host commands', () => {
  it('rejects a stale dock feed before delivery, retaining unread output', async () => {
    const { panels, calls, posted, panel } = harness(() => { throw new Error('must not call daemon'); });
    await message(panels, panel, { type: 'feedJobOutput', jobId: 'build-42', targetSessionId: 'root-session', requestId: 'feed:1' });
    expect(calls).toEqual([]);
    expect(posted).toEqual([{ type: 'backgroundWorkActionResult', key: 'feed:build-42', requestId: 'feed:1', message: 'Could not feed job: Reconnecting — job status may be stale.' }]);
  });

  it('rejects dock actions after a disconnect clears a previously successful job snapshot', async () => {
    const { panels, calls, panel } = harness(async (method) => {
      if (method === 'daemon.status') return { capabilities: { taskTree: {}, detachedJobs: {} } };
      if (method === 'tasks.list') return { nodes: [], snapshotRevision: '1', discoveryComplete: true };
      if (method === 'jobs.list') return { jobs: [job()], snapshotRevision: '1' };
      throw new Error(`unexpected ${method}`);
    });
    (panels as any).readyPanels.add('root-session');
    await (panels as any).postWorkProjection('root-session', panel);
    panels.workProjectionDisconnected();
    await message(panels, panel, { type: 'feedJobOutput', jobId: 'build-42', targetSessionId: 'root-session', requestId: 'feed:disconnected' });
    expect(calls.map(({ method }) => method)).not.toContain('jobs.get');
  });

  it('rejects dock actions while a new projection is waiting for daemon status', async () => {
    const status = deferred<unknown>();
    const { panels, calls, panel } = harness((method) => method === 'daemon.status' ? status.promise : (() => { throw new Error(`unexpected ${method}`); })());
    ready(panels);
    const refresh = (panels as any).postWorkProjection('root-session', panel);
    await message(panels, panel, { type: 'feedJobOutput', jobId: 'build-42', targetSessionId: 'root-session', requestId: 'feed:refreshing' });
    expect(calls.map(({ method }) => method)).not.toContain('jobs.get');
    status.resolve({ capabilities: {} }); await refresh;
  });

  it('uses the clicked process identity and refreshes only after accepted feed', async () => {
    const { panels, calls, posted, panel } = harness((method) => {
      if (method === 'jobs.get') return { job: { ...job(), process: { pid: 4, procStart: 'start-1', verifiedAt: 'now' } } };
      if (method === 'jobs.feedToSession') return { accepted: true, deliveredThrough: '250', queued: true, job: job() };
      if (method === 'daemon.status') return { capabilities: {} };
      throw new Error(`unexpected ${method}`);
    });
    ready(panels);
    await message(panels, panel, { type: 'feedJobOutput', jobId: 'build-42', targetSessionId: 'root-session', expectedProcStart: 'start-1', requestId: 'feed:2' });
    expect(calls.slice(0, 2)).toEqual([{ method: 'jobs.get', params: { jobId: 'build-42' } }, { method: 'jobs.feedToSession', params: { jobId: 'build-42', sessionId: 'root-session' } }]);
    expect(posted).toContainEqual({ type: 'backgroundWorkActionResult', key: 'feed:build-42', requestId: 'feed:2' });
  });

  it('keeps the ready job controls usable when the task snapshot failed, while refusing task mutation', async () => {
    const { panels, calls, posted, panel } = harness((method) => {
      if (method === 'jobs.get') return { job: job() };
      if (method === 'jobs.feedToSession') return { accepted: true, deliveredThrough: '250', queued: true, job: job() };
      if (method === 'daemon.status') return { capabilities: {} };
      throw new Error(`unexpected ${method}`);
    });
    ready(panels, false, true);

    await message(panels, panel, { type: 'feedJobOutput', jobId: 'build-42', targetSessionId: 'root-session', requestId: 'feed:ready-job' });
    await message(panels, panel, { type: 'stopTaskExact', ref, expectedExecutionId: 'exec-1', requestId: 'stop:failed-task' });

    expect(calls.slice(0, 2)).toEqual([
      { method: 'jobs.get', params: { jobId: 'build-42' } },
      { method: 'jobs.feedToSession', params: { jobId: 'build-42', sessionId: 'root-session' } },
    ]);
    expect(calls.map(({ method }) => method)).not.toContain('tasks.get');
    expect(posted).toContainEqual({ type: 'backgroundWorkActionResult', key: 'task-stop:root-session\u0000parent/worker', requestId: 'stop:failed-task', message: 'Could not stop task: Reconnecting — task status may be stale.' });
  });

  it('rejects absent or mismatched fresh identities before any job or task mutation', async () => {
    const liveJob = { ...job(), process: { pid: 4, procStart: 'fresh-start', verifiedAt: 'now' } };
    const liveTask = { ...task(), executionId: 'fresh-execution' };
    const { panels, calls, posted, panel } = harness((method) => {
      if (method === 'jobs.get') return { job: liveJob };
      if (method === 'tasks.get') return { node: liveTask };
      throw new Error(`unexpected mutation ${method}`);
    });
    ready(panels);

    await message(panels, panel, { type: 'feedJobOutput', jobId: 'build-42', targetSessionId: 'root-session', requestId: 'feed:missing' });
    await message(panels, panel, { type: 'sampleJobOutput', jobId: 'build-42', targetSessionId: 'root-session', expectedProcStart: 'old-start', requestId: 'sample:stale' });
    await message(panels, panel, { type: 'stopTaskExact', ref, expectedExecutionId: undefined, requestId: 'task:missing' });
    await message(panels, panel, { type: 'stopTaskExact', ref, expectedExecutionId: 'old-execution', requestId: 'task:stale' });

    expect(calls.map(({ method }) => method)).toEqual(['jobs.get', 'jobs.get', 'tasks.get', 'tasks.get']);
    expect(posted.filter((entry: any) => entry.type === 'backgroundWorkActionResult').every((entry: any) => entry.message !== undefined)).toBe(true);
  });

  it('rejects an observed job stop without mutating the process', async () => {
    const observed = { ...job(), ownership: 'observed' as const, process: { pid: 4, procStart: 'start-1', verifiedAt: 'now' } };
    const { panels, calls, posted, panel } = harness((method) => method === 'jobs.get' ? { job: observed } : (() => { throw new Error(`unexpected ${method}`); })());
    ready(panels);
    await message(panels, panel, { type: 'stopJob', jobId: 'build-42', expectedProcStart: 'start-1', requestId: 'stop:observed' });
    expect(calls).toEqual([{ method: 'jobs.get', params: { jobId: 'build-42' } }]);
    expect(posted).toContainEqual({ type: 'backgroundWorkActionResult', key: 'job-stop:build-42', requestId: 'stop:observed', message: 'Could not stop job: Stop is unavailable because this process is not a verified managed job.' });
  });

  it('rejects a freshly stale job before any mutation', async () => {
    const stale = { ...job(), stale: { since: '2026-09-14T00:01:00Z', reason: 'process-unverified' as const } };
    const { panels, calls, posted, panel } = harness((method) => method === 'jobs.get' ? { job: stale } : (() => { throw new Error(`unexpected ${method}`); })());
    ready(panels);
    await message(panels, panel, { type: 'sampleJobOutput', jobId: 'build-42', targetSessionId: 'root-session', requestId: 'sample:stale-job' });
    expect(calls).toEqual([{ method: 'jobs.get', params: { jobId: 'build-42' } }]);
    expect(posted).toContainEqual({ type: 'backgroundWorkActionResult', key: 'sample:build-42', requestId: 'sample:stale-job', message: 'Could not sample job: This job is stale; refresh before retrying.' });
  });

  it('fences a job action when its projection changes while jobs.get is pending', async () => {
    const gate = deferred<unknown>();
    const { panels, calls, posted, panel } = harness((method) => method === 'jobs.get' ? gate.promise : (() => { throw new Error(`unexpected ${method}`); })());
    ready(panels);
    const pending = message(panels, panel, { type: 'feedJobOutput', jobId: 'build-42', targetSessionId: 'root-session', requestId: 'feed:raced' });
    (panels as any).invalidateWorkProjection('root-session');
    gate.resolve({ job: job() });
    await pending;
    expect(calls).toEqual([{ method: 'jobs.get', params: { jobId: 'build-42' } }]);
    expect(posted).toContainEqual({ type: 'backgroundWorkActionResult', key: 'feed:build-42', requestId: 'feed:raced', message: 'Could not feed job: Reconnecting — job status may be stale.' });
  });

  it('answers a duplicate request as busy and performs only one mutation', async () => {
    const gate = deferred<unknown>();
    const { panels, calls, posted, panel } = harness((method) => {
      if (method === 'jobs.get') return gate.promise;
      if (method === 'jobs.feedToSession') return { accepted: true, deliveredThrough: '250', queued: true, job: job() };
      if (method === 'daemon.status') return { capabilities: {} };
      throw new Error(`unexpected ${method}`);
    });
    ready(panels);
    const first = message(panels, panel, { type: 'feedJobOutput', jobId: 'build-42', targetSessionId: 'root-session', requestId: 'feed:first' });
    await message(panels, panel, { type: 'feedJobOutput', jobId: 'build-42', targetSessionId: 'root-session', requestId: 'feed:duplicate' });
    gate.resolve({ job: job() }); await first;
    expect(calls.filter(({ method }) => method === 'jobs.feedToSession')).toHaveLength(1);
    expect(posted).toContainEqual({ type: 'backgroundWorkActionResult', key: 'feed:build-42', requestId: 'feed:duplicate', message: 'Could not feed job: This action is already in progress.' });
  });

  it('refreshes a cursor conflict and gives the user a retryable refusal without an optimistic overlay', async () => {
    const { panels, calls, posted, panel } = harness((method) => {
      if (method === 'jobs.get') return { job: job() };
      if (method === 'jobs.feedToSession') throw new DaemonRpcError(RpcErrorCodes.JobCursorConflict, 'watermark moved');
      if (method === 'daemon.status') return { capabilities: {} };
      throw new Error(`unexpected ${method}`);
    });
    ready(panels);
    await message(panels, panel, { type: 'feedJobOutput', jobId: 'build-42', targetSessionId: 'root-session', requestId: 'feed:conflict' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls.map(({ method }) => method)).toContain('daemon.status');
    expect(posted).toContainEqual({ type: 'backgroundWorkActionResult', key: 'feed:build-42', requestId: 'feed:conflict', message: 'Could not feed job: Output changed while delivering. Refreshed; retry.' });
    expect(posted.some((entry: any) => entry.type === 'workProjectionEvent' && entry.event.type === 'jobUpdated')).toBe(false);
  });
  it('rechecks a job in the active root, tails from its latest end cursor, and never acknowledges output', async () => {
    const { panels, calls, posted, panel } = harness((method) => {
      if (method === 'jobs.get') return { job: job() };
      if (method === 'jobs.readOutput') return { chunks: [chunk('last lines')], truncated: true, hasMore: true, end: '250' };
      throw new Error(`unexpected ${method}`);
    });

    await message(panels, panel, { type: 'readJobOutput', jobId: 'build-42' });

    expect(calls).toEqual([
      { method: 'jobs.get', params: { jobId: 'build-42' } },
      { method: 'jobs.readOutput', params: { jobId: 'build-42', before: '250', maxBytes: 32 * 1024, maxLines: 200 } },
    ]);
    expect(calls.map(({ method }) => method)).not.toContain('jobs.ackOutput');
    expect(posted).toEqual([{ type: 'jobOutput', jobId: 'build-42', chunks: [chunk('last lines')], truncated: true, hasMore: true, end: '250' }]);
  });

  it('reports a rerouted job to the requesting dock instead of leaving its disclosure pending', async () => {
    const { panels, calls, posted, panel } = harness((method) => {
      if (method === 'jobs.get') return { job: job('another-root') };
      throw new Error(`unexpected ${method}`);
    });

    await message(panels, panel, { type: 'readJobOutput', jobId: 'build-42' });

    expect(calls).toEqual([{ method: 'jobs.get', params: { jobId: 'build-42' } }]);
    expect(posted).toEqual([{ type: 'jobOutputError', jobId: 'build-42', message: 'Could not read job output: This job is no longer available in this session.' }]);
  });

  it('only delivers the newest read and drops a late response after its panel closes', async () => {
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    let reads = 0;
    const { panels, posted, panel } = harness((method) => {
      if (method === 'jobs.get') return { job: job() };
      if (method === 'jobs.readOutput') return reads++ === 0 ? first.promise : second.promise;
      throw new Error(`unexpected ${method}`);
    });

    const older = message(panels, panel, { type: 'readJobOutput', jobId: 'build-42' });
    const newer = message(panels, panel, { type: 'readJobOutput', jobId: 'build-42' });
    second.resolve({ chunks: [chunk('newest')], truncated: false, hasMore: false, end: '250' });
    await newer;
    first.resolve({ chunks: [chunk('stale')], truncated: false, hasMore: false, end: '250' });
    await older;
    expect(posted).toEqual([{ type: 'jobOutput', jobId: 'build-42', chunks: [chunk('newest')], truncated: false, hasMore: false, end: '250' }]);

    const closed = message(panels, panel, { type: 'readJobOutput', jobId: 'build-42' });
    (panels as any).panels.delete('root-session');
    // The third read starts after the first two complete, so its output cannot be superseded.
    await closed;
    expect(posted).toHaveLength(1);
  });

  it('resolves the canonical TaskRef and routes Claude sidecars and Codex threads to their existing targets', async () => {
    const routes: { method: string; params: unknown }[] = [];
    const { panels, calls, panel } = harness(() => {
      return { node: task(), target: { provider: 'claude', sessionId: 'claude-owner', agentId: 'agent-7' }, lineage: { nodes: [] } };
    });
    (panels as any).openSubagent = async (sessionId: string, view: unknown) => routes.push({ method: `subagent:${sessionId}`, params: view });
    (panels as any).open = async (sessionId: string) => routes.push({ method: `open:${sessionId}`, params: undefined });

    await message(panels, panel, { type: 'openTaskTranscript', ref });
    (panels as any).client.call = async (method: string, params: unknown) => {
      calls.push({ method, params });
      return { node: task('Codex child'), target: { provider: 'codex', sessionId: 'codex-thread-owner', threadId: 'thread-9' }, lineage: { nodes: [] } };
    };
    await message(panels, panel, { type: 'openTaskTranscript', ref });

    expect(calls).toEqual([
      { method: 'tasks.resolveTranscript', params: { ref } },
      { method: 'tasks.resolveTranscript', params: { ref } },
    ]);
    expect(routes).toEqual([
      { method: 'subagent:claude-owner', params: { label: 'nested worker', agentId: 'agent-7' } },
      { method: 'open:codex-thread-owner', params: undefined },
    ]);
  });
});
