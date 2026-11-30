import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { TaskRegistry, taskRegistryPath, type TaskObservation } from '../src/task-registry.js';
import { TaskService, type TaskDiscovery } from '../src/task-service.js';

const root = 'root-a';
function sighting(overrides: Partial<TaskObservation> = {}): TaskObservation {
  return { rootSessionId: root, provider: 'test', ownerSessionId: 'owner', providerTaskId: 'task-a', executionId: 'run-a', summary: { taskId: 'display-a', kind: 'subagent', label: 'A', state: 'running' }, parent: { kind: 'session', sessionId: root }, observation: 'live', control: { canStop: true, canOpenTranscript: true, stopScope: 'task' }, ...overrides };
}
async function store(path?: string) { const directory = path ? undefined : await mkdtemp(join(tmpdir(), 'sessionplane-task-service-')); const registry = new TaskRegistry(path ?? taskRegistryPath(directory!)); await registry.load(); return registry; }

describe('TaskService', () => {
  it('maps permission provenance only from an exact cached Claude sidecar identity', async () => {
    const registry = await store();
    const task = await registry.observe(sighting({ provider: 'claude', ownerSessionId: root, providerTaskId: 'agent-a', executionId: null, transcript: { sessionId: root, agentId: 'agent-a' } }));
    const service = new TaskService(registry, async () => ({ observations: [], discoveryComplete: false }));
    expect(service.permissionTask(root, 'claude', 'agent-a')).toEqual(task.ref);
    expect(service.permissionTask(root, 'codex', 'agent-a')).toBeUndefined();
    expect(service.permissionTask('other-root', 'claude', 'agent-a')).toBeUndefined();
    await service.remove(task.ref);
    expect(service.permissionTask(root, 'claude', 'agent-a')).toBeUndefined();
  });

  it('pages child-before-parent lineage, retains removed ancestors, and rejects stale or cross-target cursors', async () => {
    let now = 10;
    const directory = await mkdtemp(join(tmpdir(), 'sessionplane-task-lineage-'));
    const registry = new TaskRegistry(taskRegistryPath(directory), { now: () => now, snapshotTtlMs: 5 }); await registry.load();
    const parentIdentity = { provider: 'claude', ownerSessionId: root, providerTaskId: 'parent', executionId: null } as const;
    const child = await registry.observe(sighting({ ...parentIdentity, providerTaskId: 'child', summary: { taskId: 'child', kind: 'subagent', label: 'Child', state: 'running' }, parent: { kind: 'task', rootSessionId: root, identity: parentIdentity }, transcript: { sessionId: root, agentId: 'child' } }));
    const first = registry.resolveTranscript(child.ref, { limit: 1 })!;
    expect(first.lineage.nodes).toHaveLength(1);
    expect(first.lineage.nodes[0]!.summary.label).toBe('Unresolved ancestor');
    const other = await registry.observe(sighting({ provider: 'claude', ownerSessionId: root, providerTaskId: 'other', executionId: null, transcript: { sessionId: root, agentId: 'other' } }));
    expect(() => registry.resolveTranscript(other.ref, { cursor: first.lineage.nextCursor! })).toThrow(/snapshot expired/i);
    now += 6;
    expect(() => registry.resolveTranscript(child.ref, { cursor: first.lineage.nextCursor! })).toThrow(/snapshot expired/i);
    const parent = await registry.observe(sighting({ ...parentIdentity, summary: { taskId: 'parent', kind: 'subagent', label: 'Parent', state: 'closed' }, parent: { kind: 'session', sessionId: root }, transcript: { sessionId: root, agentId: 'parent' } }));
    await registry.remove(parent.ref);
    expect(registry.resolveTranscript(child.ref)!.lineage.nodes.map((node) => node.ref)).toEqual([parent.ref, child.ref]);
    const mismatched = await registry.observe(sighting({ provider: 'claude', ownerSessionId: root, providerTaskId: 'mismatch', executionId: null, transcript: { sessionId: root, agentId: 'different-agent' } }));
    expect(registry.resolveTranscript(mismatched.ref)).toBeUndefined();
  });

  it('coalesces same-root refreshes, serializes removal, and allows other roots to proceed', async () => {
    const registry = await store(); let calls = 0; let release!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const discover: TaskDiscovery = async (which) => { calls++; if (which === root) await blocked; return { observations: [sighting({ rootSessionId: which, parent: { kind: 'session', sessionId: which } })], discoveryComplete: true }; };
    const service = new TaskService(registry, discover);
    const one = service.refresh(root); const two = service.refresh(root);
    expect(one).toBe(two);
    const other = service.refresh('root-b'); await other;
    expect(registry.list('root-b').nodes).toHaveLength(1);
    release(); await Promise.all([one, two]);
    const node = registry.list(root).nodes[0]!;
    await expect(service.remove(node.ref)).resolves.toBe(true);
    expect(calls).toBe(2);
  });

  it('gates first pages and gets on reconciliation, while cursor pages preserve their snapshot', async () => {
    const registry = await store(); let phase = 0; let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const service = new TaskService(registry, async () => { phase++; if (phase === 2) await gate; return { observations: [sighting(), sighting({ providerTaskId: 'task-b', executionId: 'run-b', summary: { taskId: 'display-b', kind: 'subagent', label: 'B', state: 'running' } })], discoveryComplete: true }; });
    const first = await service.list(root, { limit: 1 });
    expect(first.discoveryComplete).toBe(true); expect(first.nextCursor).toBeDefined();
    const refresh = service.refresh(root);
    const cursor = await service.list(root, { cursor: first.nextCursor! });
    expect(cursor.nodes.map((node) => node.summary.taskId)).toEqual(['display-b']);
    const pendingGet = service.get(first.nodes[0]!.ref); let settled = false; void pendingGet.then(() => { settled = true; });
    await Promise.resolve(); expect(settled).toBe(false);
    release(); await refresh; await expect(pendingGet).resolves.toBeDefined();
  });

  it('keeps verified ancestry and never treats historical closure as provider-confirmed termination', async () => {
    const registry = await store();
    const parent = await registry.observe(sighting({ providerTaskId: 'parent', executionId: 'parent', summary: { taskId: 'parent', kind: 'subagent', label: 'Parent', state: 'running' } }));
    const child = await registry.observe(sighting({ providerTaskId: 'child', executionId: 'child', summary: { taskId: 'child', kind: 'subagent', label: 'Child', state: 'running' }, parent: { kind: 'task', rootSessionId: root, identity: { provider: 'test', ownerSessionId: 'owner', providerTaskId: 'parent', executionId: 'parent' } } }));
    const service = new TaskService(registry, async () => ({ observations: [sighting({ providerTaskId: 'child', executionId: 'child', summary: { taskId: 'child', kind: 'subagent', label: 'Child', state: 'closed' }, observation: 'historical', parent: undefined, control: undefined })], discoveryComplete: false }));
    await service.refresh(root);
    expect(registry.get(child.ref)?.parent).toEqual({ kind: 'task', ref: parent.ref });
    expect(registry.get(child.ref)?.summary.state).toBe('running');
    expect(registry.get(child.ref)?.control.canStop).toBe(false);
    expect(registry.list(root).discoveryComplete).toBe(false);
    const complete = new TaskService(registry, async () => ({ observations: [sighting({ providerTaskId: 'child', executionId: 'child', summary: { taskId: 'child', kind: 'subagent', label: 'Child', state: 'closed' }, observation: 'historical', parent: undefined, control: undefined })], discoveryComplete: true }));
    await complete.refresh(root);
    expect(registry.get(child.ref)?.summary.state).toBe('running');
  });

  it('does not churn revisions for unchanged discovery after registry reload', async () => {
    const stable = sighting({ summary: { taskId: 'display-a', kind: 'subagent', label: 'A', state: 'closed' }, observation: 'historical', control: { canStop: false, canOpenTranscript: true, stopScope: 'unknown' } });
    const first = await store(); const service = new TaskService(first, async () => ({ observations: [stable], discoveryComplete: true }));
    await service.refresh(root); const path = first.path;
    const restarted = await store(path); const before = restarted.find(root, stable)!.revision;
    const again = new TaskService(restarted, async () => ({ observations: [stable], discoveryComplete: true }));
    await again.refresh(root);
    expect(restarted.find(root, stable)!.revision).toBe(before);
  });

  it('removes a provider identity after reload without depending on a fresh update event', async () => {
    const first = await store();
    await first.observe(sighting({ provider: 'codex', ownerSessionId: root, providerTaskId: 'child', executionId: null }));
    const restarted = await store(first.path);
    const service = new TaskService(restarted, async () => ({ observations: [], discoveryComplete: false }));
    await expect(service.removeByIdentity(root, { provider: 'codex', ownerSessionId: root, providerTaskId: 'child', executionId: null })).resolves.toBe(true);
    expect(restarted.list(root).nodes).toHaveLength(0);
  });

  it('queues identity deletion behind an in-flight refresh', async () => {
    const registry = await store(); let release!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const service = new TaskService(registry, async () => {
      await blocked;
      return { observations: [sighting({ provider: 'codex', ownerSessionId: root, providerTaskId: 'child', executionId: null })], discoveryComplete: true };
    });
    const refresh = service.refresh(root);
    const remove = service.removeByIdentity(root, { provider: 'codex', ownerSessionId: root, providerTaskId: 'child', executionId: null });
    release(); await refresh;
    await expect(remove).resolves.toBe(true);
    expect(registry.list(root).nodes).toHaveLength(0);
  });

  it('does not evict a client cursor or write coverage for repeated unchanged refreshes', async () => {
    let writes = 0; const directory = await mkdtemp(join(tmpdir(), 'sessionplane-task-service-noop-'));
    const registry = new TaskRegistry(taskRegistryPath(directory), { persist: async (path, contents) => { writes++; await writeFile(path, contents); } }); await registry.load();
    const service = new TaskService(registry, async () => ({ observations: [sighting(), sighting({ providerTaskId: 'task-b', executionId: 'run-b', summary: { taskId: 'display-b', kind: 'subagent', label: 'B', state: 'running' } })], discoveryComplete: true }));
    const first = await service.list(root, { limit: 1 }); const afterFirst = writes;
    for (let index = 0; index < 20; index++) await service.refresh(root);
    expect(writes).toBe(afterFirst);
    await expect(service.list(root, { cursor: first.nextCursor! })).resolves.toMatchObject({ nodes: [{ summary: { taskId: 'display-b' } }] });
  });

  it('expires omitted live claims without inferring removal or closure', async () => {
    const registry = await store();
    const omitted = await registry.observe(sighting({ lifetime: 'background', transcript: { sessionId: 'transcript-a' } }));
    const returned = await registry.observe(sighting({ providerTaskId: 'task-b', executionId: 'run-b', summary: { taskId: 'display-b', kind: 'subagent', label: 'B', state: 'running' } }));
    const other = await registry.observe(sighting({ rootSessionId: 'root-b', providerTaskId: 'task-other', executionId: 'run-other', parent: { kind: 'session', sessionId: 'root-b' } }));
    let complete = false;
    const service = new TaskService(registry, async () => ({ observations: [sighting({ providerTaskId: 'task-b', executionId: 'run-b', summary: { taskId: 'display-b', kind: 'subagent', label: 'B', state: 'running' } })], discoveryComplete: complete }));

    await service.refresh(root);
    const stale = registry.get(omitted.ref)!;
    expect(stale.summary.state).toBe('running');
    expect(stale.parent).toEqual({ kind: 'session', sessionId: root });
    expect(stale.lifetime).toBe('background');
    expect(stale.transcript).toEqual({ sessionId: 'transcript-a' });
    expect(stale.observation).toBe('unknown');
    expect(stale.control).toEqual({ canStop: false, canOpenTranscript: true, stopScope: 'unknown' });
    expect(registry.get(returned.ref)?.observation).toBe('live');
    expect(registry.get(returned.ref)?.control.canStop).toBe(true);
    expect(registry.get(other.ref)?.observation).toBe('live');

    const revision = stale.revision;
    complete = true;
    await service.refresh(root);
    expect(registry.get(omitted.ref)?.revision).toBe(revision);
    expect(registry.get(omitted.ref)?.summary.state).toBe('running');
  });

  it('expires live claims after a source rejection but keeps historical omissions stable', async () => {
    const registry = await store();
    const live = await registry.observe(sighting());
    const historical = await registry.observe(sighting({ providerTaskId: 'historical', executionId: 'historical', observation: 'historical', control: { canStop: false, canOpenTranscript: true, stopScope: 'unknown' } }));
    const historicalRevision = historical.revision;
    const service = new TaskService(registry, async () => { throw new Error('source unavailable'); });
    await expect(service.refresh(root)).rejects.toThrow('source unavailable');
    expect(registry.get(live.ref)?.observation).toBe('unknown');
    expect(registry.get(live.ref)?.control).toEqual({ canStop: false, canOpenTranscript: true, stopScope: 'unknown' });
    expect(registry.get(historical.ref)?.observation).toBe('historical');
    expect(registry.get(historical.ref)?.revision).toBe(historicalRevision);
  });

  it('restores complete coverage after changed complete reconciliation, then stays stable', async () => {
    const registry = await store();
    await registry.observe(sighting({ summary: { taskId: 'display-a', kind: 'subagent', label: 'old', state: 'running' } }));
    await registry.setDiscoveryComplete(root, true);
    const current = sighting({ summary: { taskId: 'display-a', kind: 'subagent', label: 'new', state: 'running' } });
    const service = new TaskService(registry, async () => ({ observations: [current], discoveryComplete: true }));
    await service.refresh(root);
    expect(registry.discoveryComplete(root)).toBe(true);
    const revision = registry.find(root, current)!.revision;
    await service.refresh(root);
    expect(registry.discoveryComplete(root)).toBe(true);
    expect(registry.find(root, current)!.revision).toBe(revision);
  });

  it('forwards only committed registry events and retains removed ancestors referenced by children', async () => {
    const registry = await store(); const events: string[] = [];
    const service = new TaskService(registry, async () => ({ observations: [sighting()], discoveryComplete: true }));
    service.subscribe((event) => events.push(`${event.type}:${event.ref.taskKey}`));
    await service.refresh(root); const parent = registry.find(root, sighting())!;
    await registry.observe(sighting({ providerTaskId: 'child', executionId: 'child', summary: { taskId: 'child', kind: 'subagent', label: 'Child', state: 'running' }, parent: { kind: 'task', rootSessionId: root, identity: { provider: 'test', ownerSessionId: 'owner', providerTaskId: 'task-a', executionId: 'run-a' } } }));
    await service.remove(parent.ref);
    expect(registry.get(parent.ref)).toBeDefined();
    expect(events.filter((event) => event.startsWith('updated:'))).toHaveLength(3);
  });

  it('never returns a complete fresh list after source or persistence failure', async () => {
    const registry = await store(); await registry.setDiscoveryComplete(root, true);
    const failingSource = new TaskService(registry, async () => { throw new Error('source unavailable'); });
    await expect(failingSource.list(root)).rejects.toThrow('source unavailable');
    expect(registry.list(root).discoveryComplete).toBe(false);
    const bad = new TaskRegistry(taskRegistryPath(await mkdtemp(join(tmpdir(), 'sessionplane-task-service-fail-'))), { persist: async () => { throw new Error('disk full'); } }); await bad.load();
    const failingPersist = new TaskService(bad, async () => ({ observations: [sighting()], discoveryComplete: true }));
    await expect(failingPersist.list(root)).rejects.toThrow('disk full');
  });

  it('drains accepted work before close and refuses later operations', async () => {
    const registry = await store(); let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const service = new TaskService(registry, async () => { await gate; return { observations: [sighting()], discoveryComplete: true }; });
    const refresh = service.refresh(root); const close = service.close();
    await expect(service.list(root)).rejects.toThrow('closed');
    release(); await Promise.all([refresh, close]);
  });
});
