import { describe, expect, it } from 'vitest';

import { RpcErrorCodes, type DetachedJob, type TaskNode } from '@sessionplane/protocol';

import { ChatPanels } from '../src/chat-panel.js';
import { DaemonRpcError } from '../src/daemon-client.js';

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => { resolve = next; });
  return { promise, resolve };
};
const task = (key: string): TaskNode => ({ ref: { rootSessionId: 's1', taskKey: key }, parent: null, parentage: 'verified', summary: { taskId: key, kind: 'subagent', label: key, state: 'running' }, provider: 'claude', lifetime: 'background', relationToOwnerTurn: 'non-blocking', observation: 'live', control: { canStop: true, canOpenTranscript: true, stopScope: 'task' }, revision: '1' });
const job = (id: string, sessionId = 's1'): DetachedJob => ({ jobId: id, kind: 'shell', ownership: 'managed', label: id, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', provenance: { createdBy: 'user', sessionId }, state: 'running', control: { canStop: true, canOpenTerminal: true }, output: { startCursor: '0', endCursor: '0', retainedBytes: 0, unreadBytes: 0 }, sampling: { mode: 'off', sampledCursor: '0' } });
const status = { version: 'x', pid: 1, capabilities: { taskTree: { rpcVersion: 1, storeVersion: 1 }, detachedJobs: { rpcVersion: 1, storeVersion: 1 } } };

function harness(call: (method: string, params: any) => Promise<any>) {
  const posted: any[] = [];
  const panel = { webview: { postMessage: (message: any) => { posted.push(message); return Promise.resolve(true); } } };
  const panels = new ChatPanels({} as never, { call } as never, () => undefined);
  (panels as any).panels.set('s1', panel);
  (panels as any).readyPanels.add('s1');
  return { panels, panel, posted };
}

describe('work projection host synchronization', () => {
  it('lists terminal jobs scoped to the open session and forwards a task event racing its first snapshot', async () => {
    const calls: any[] = [];
    const gate = deferred<any>();
    const { panels, panel, posted } = harness(async (method, params) => {
      calls.push({ method, params });
      if (method === 'daemon.status') return gate.promise;
      if (method === 'tasks.list') return { nodes: [], snapshotRevision: '1', discoveryComplete: true };
      return { jobs: [job('j')], snapshotRevision: '1' };
    });
    const refresh = (panels as any).postWorkProjection('s1', panel);
    panels.routeWorkEvent('tasks.updated', { node: task('raced'), revision: '2' });
    gate.resolve(status); await refresh;
    expect(calls).toContainEqual({ method: 'jobs.list', params: { sessionId: 's1', includeTerminal: true } });
    expect(posted.map((message) => message.type)).toEqual(['workProjectionEvent', 'workProjectionSnapshot']);
  });

  it('forwards a removal after an update races a snapshot, even after snapshot membership replaces the host cache', async () => {
    const gate = deferred<any>();
    const { panels, panel, posted } = harness(async (method) => {
      if (method === 'daemon.status') return gate.promise;
      if (method === 'tasks.list') return { nodes: [], snapshotRevision: '1', discoveryComplete: true };
      return { jobs: [job('raced')], snapshotRevision: '1' };
    });
    const refresh = (panels as any).postWorkProjection('s1', panel);
    panels.routeWorkEvent('job.updated', { job: job('raced'), revision: '2' });
    gate.resolve(status); await refresh;
    panels.routeWorkEvent('job.removed', { jobId: 'raced', revision: '3' });
    expect(posted.filter((message) => message.type === 'workProjectionEvent').map((message) => message.event))
      .toEqual([{ type: 'jobUpdated', job: job('raced'), revision: '2' }, { type: 'jobRemoved', jobId: 'raced', revision: '3' }]);
  });

  it('forwards a scope-change removal without relying on the host membership cache', () => {
    const { panels, posted } = harness(async () => ({ jobs: [], snapshotRevision: '1' }));
    panels.routeWorkEvent('job.updated', { job: job('moved', 's2'), revision: '2' });
    expect(posted).toEqual([{ type: 'workProjectionEvent', event: { type: 'jobRemoved', jobId: 'moved', revision: '2' } }]);
  });

  it('reloads the root-scoped list when a broadcast carries another reader watermark', async () => {
    let lists = 0;
    const rootProjection = job('shared'); rootProjection.output.unreadBytes = 9;
    const otherReader = job('shared'); otherReader.sampling.targetSessionId = 's2'; otherReader.output.unreadBytes = 0;
    const { panels, panel, posted } = harness(async (method) => {
      if (method === 'daemon.status') return status;
      if (method === 'tasks.list') return { nodes: [], snapshotRevision: '1', discoveryComplete: true };
      lists += 1; return { jobs: [rootProjection], snapshotRevision: String(lists) };
    });
    await (panels as any).postWorkProjection('s1', panel);
    panels.routeWorkEvent('job.updated', { job: otherReader, revision: '2' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const snapshots = posted.filter((message) => message.type === 'workProjectionSnapshot');
    expect(lists).toBe(2);
    expect(posted).toContainEqual({ type: 'workProjectionSequenceGap' });
    expect(snapshots.at(-1).jobs).toEqual([rootProjection]);
    expect(posted.some((message) => message.type === 'workProjectionEvent' && message.event.type === 'jobUpdated')).toBe(false);
  });

  it('does not add a job broadcast for another root', () => {
    const { panels, posted } = harness(async () => ({ jobs: [], snapshotRevision: '1' }));
    panels.routeWorkEvent('job.updated', { job: job('other-root', 's2'), revision: '2' });
    expect(posted).toEqual([{ type: 'workProjectionEvent', event: { type: 'jobRemoved', jobId: 'other-root', revision: '2' } }]);
  });

  it('drops an older refresh that completes after a newer one', async () => {
    const first = deferred<any>(); let statuses = 0;
    const { panels, panel, posted } = harness(async (method) => {
      if (method === 'daemon.status') return statuses++ === 0 ? first.promise : status;
      if (method === 'tasks.list') return { nodes: [], snapshotRevision: '2', discoveryComplete: true };
      return { jobs: [job('fresh')], snapshotRevision: '2' };
    });
    const old = (panels as any).postWorkProjection('s1', panel);
    await (panels as any).postWorkProjection('s1', panel);
    first.resolve(status); await old;
    expect(posted.filter((message) => message.type === 'workProjectionSnapshot')).toHaveLength(1);
  });

  it('does not clear stale state with a reply that arrives after disconnect', async () => {
    const gate = deferred<any>();
    const { panels, panel, posted } = harness(async (method) => method === 'daemon.status' ? gate.promise : { nodes: [], jobs: [], snapshotRevision: '1', discoveryComplete: true });
    const refresh = (panels as any).postWorkProjection('s1', panel);
    panels.workProjectionDisconnected(); gate.resolve(status); await refresh;
    expect(posted.map((message) => message.type)).toEqual(['workProjectionDisconnected']);
  });

  it('fences an old refresh and buffers events across resubscription', async () => {
    const old = deferred<any>(); let statuses = 0;
    const { panels, panel, posted } = harness(async (method) => {
      if (method === 'sessions.subscribe') return { session: { project: { rootPath: '/' }, provider: 'claude' }, items: [] };
      if (method === 'commands.list') return [];
      if (method === 'models.list') return { models: [] };
      if (method === 'daemon.status') return statuses++ === 0 ? old.promise : status;
      if (method === 'tasks.list') return { nodes: [], snapshotRevision: '2', discoveryComplete: true };
      return { jobs: [], snapshotRevision: '2' };
    });
    const refresh = (panels as any).postWorkProjection('s1', panel);
    panels.resubscribeAll();
    panels.routeWorkEvent('tasks.updated', { node: task('during-reconnect'), revision: '3' });
    old.resolve(status); await refresh;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(posted.map((message) => message.type)).toContain('workProjectionDisconnected');
    expect(posted.filter((message) => message.type === 'workProjectionSnapshot')).toHaveLength(1);
    expect(posted.filter((message) => message.type === 'workProjectionEvent')).toHaveLength(1);
  });

  it('keeps task facts usable when jobs are unsupported', async () => {
    const { panels, panel, posted } = harness(async (method) => {
      if (method === 'daemon.status') return status;
      if (method === 'tasks.list') return { nodes: [task('t')], snapshotRevision: '1', discoveryComplete: true };
      throw new DaemonRpcError(RpcErrorCodes.MethodNotFound, 'old daemon');
    });
    await (panels as any).postWorkProjection('s1', panel);
    expect(posted.at(-1)).toMatchObject({ type: 'workProjectionSnapshot', taskTree: 'ready', detachedJobs: 'unsupported', tasks: [task('t')], jobs: [] });
  });

  it('restarts a task snapshot once when its cursor expires', async () => {
    let taskLists = 0;
    const { panels, panel, posted } = harness(async (method) => {
      if (method === 'daemon.status') return status;
      if (method === 'jobs.list') return { jobs: [], snapshotRevision: '1' };
      if (taskLists++ === 0) throw new DaemonRpcError(RpcErrorCodes.TaskSnapshotExpired, 'expired');
      return { nodes: [task('after-restart')], snapshotRevision: '2', discoveryComplete: true };
    });
    await (panels as any).postWorkProjection('s1', panel);
    expect(taskLists).toBe(2);
    expect(posted.at(-1)).toMatchObject({ type: 'workProjectionSnapshot', tasks: [task('after-restart')], taskTree: 'ready' });
  });
});
