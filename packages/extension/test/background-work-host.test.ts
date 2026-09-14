import { describe, expect, it } from 'vitest';

import type { DetachedJob, TaskNode, TaskRef } from '@vsagent/protocol';

import { ChatPanels } from '../src/chat-panel.js';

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

describe('background-work host commands', () => {
  it('rejects a stale dock feed before delivery, retaining unread output', async () => {
    const { panels, calls, posted, panel } = harness(() => { throw new Error('must not call daemon'); });
    await message(panels, panel, { type: 'feedJobOutput', jobId: 'build-42', targetSessionId: 'root-session', requestId: 'feed:1' });
    expect(calls).toEqual([]);
    expect(posted).toEqual([{ type: 'backgroundWorkActionResult', key: 'feed:build-42', requestId: 'feed:1', message: 'Could not feed job: Reconnecting — status may be stale.' }]);
  });

  it('uses the clicked process identity and refreshes only after accepted feed', async () => {
    const { panels, calls, posted, panel } = harness((method) => {
      if (method === 'jobs.get') return { job: { ...job(), process: { pid: 4, procStart: 'start-1', verifiedAt: 'now' } } };
      if (method === 'jobs.feedToSession') return { accepted: true, deliveredThrough: '250', queued: true, job: job() };
      if (method === 'daemon.status') return { capabilities: {} };
      throw new Error(`unexpected ${method}`);
    });
    (panels as any).workProjectionGeneration.set('root-session', 1); (panels as any).workProjectionReady.set('root-session', true);
    await message(panels, panel, { type: 'feedJobOutput', jobId: 'build-42', targetSessionId: 'root-session', expectedProcStart: 'start-1', requestId: 'feed:2' });
    expect(calls.slice(0, 2)).toEqual([{ method: 'jobs.get', params: { jobId: 'build-42' } }, { method: 'jobs.feedToSession', params: { jobId: 'build-42', sessionId: 'root-session' } }]);
    expect(posted).toContainEqual({ type: 'backgroundWorkActionResult', key: 'feed:build-42', requestId: 'feed:2' });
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
