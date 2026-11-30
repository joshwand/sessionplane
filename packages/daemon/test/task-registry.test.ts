import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { TaskRegistry, TaskRegistryError, taskRegistryPath, type TaskObservation } from '../src/task-registry.js';

const root = 'root';
function observation(overrides: Partial<TaskObservation> = {}): TaskObservation {
  return {
    rootSessionId: root, provider: 'claude', ownerSessionId: 'owner-a', providerTaskId: 'same-id', executionId: 'run-1',
    summary: { taskId: 'same-id', kind: 'subagent', label: 'task', state: 'running' }, ...overrides,
  };
}
async function registry(options: ConstructorParameters<typeof TaskRegistry>[1] = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'sessionplane-task-registry-'));
  const result = new TaskRegistry(taskRegistryPath(dir), options);
  await result.load();
  return result;
}

describe('TaskRegistry', () => {
  it('deduplicates sightings but separates owners and retry executions durably', async () => {
    const first = await registry();
    const original = await first.observe(observation());
    expect((await first.observe(observation({ observation: 'historical' }))).ref).toEqual(original.ref);
    const otherOwner = await first.observe(observation({ ownerSessionId: 'owner-b' }));
    const retry = await first.observe(observation({ executionId: 'run-2' }));
    const unknown = await first.observe(observation({ providerTaskId: 'unknown', executionId: null }));
    expect(new Set([original.ref.taskKey, otherOwner.ref.taskKey, retry.ref.taskKey, unknown.ref.taskKey]).size).toBe(4);
    await first.remove(otherOwner.ref);
    expect((await first.observe(observation({ ownerSessionId: 'owner-b' }))).ref).toEqual(otherOwner.ref);
    const restarted = new TaskRegistry(first.path); await restarted.load();
    expect(restarted.list(root).nodes.map((node) => node.ref.taskKey)).toContain(original.ref.taskKey);
    expect(restarted.get(original.ref)?.control.canStop).toBe(false);
    expect(restarted.get(original.ref)?.observation).not.toBe('live');
  });

  it('keeps a child visible before its parent and promotes the retained ancestor stub', async () => {
    const store = await registry();
    const parent = { provider: 'claude', ownerSessionId: 'owner-a', providerTaskId: 'parent', executionId: 'p1' };
    const child = await store.observe(observation({ providerTaskId: 'child', parent: { kind: 'task', rootSessionId: root, identity: parent } }));
    expect(child.parentage).toBe('unresolved');
    expect(store.list(root).nodes).toHaveLength(2);
    const actualParent = await store.observe(observation({ ...parent, summary: { taskId: 'parent', kind: 'subagent', label: 'parent', state: 'ok' } }));
    expect(store.get(child.ref)?.parentage).toBe('verified');
    await store.remove(actualParent.ref);
    expect(store.get(actualParent.ref)?.summary.state).toBe('ok');
    expect(store.get(actualParent.ref)?.control.canStop).toBe(false);
  });

  it('does not infer a running child stopped when its parent reports stopped', async () => {
    const store = await registry();
    const parent = await store.observe(observation({ providerTaskId: 'parent', executionId: 'parent-run', parent: { kind: 'session', sessionId: root } }));
    const child = await store.observe(observation({ providerTaskId: 'child', executionId: 'child-run', parent: { kind: 'task', rootSessionId: root, identity: { provider: 'claude', ownerSessionId: 'owner-a', providerTaskId: 'parent', executionId: 'parent-run' } } }));
    await store.observe(observation({ providerTaskId: 'parent', executionId: 'parent-run', summary: { taskId: 'parent', kind: 'subagent', label: 'parent', state: 'stopped' } }));
    expect(store.get(parent.ref)?.summary.state).toBe('stopped');
    expect(store.get(child.ref)?.summary.state).toBe('running');
  });

  it('rejects cross-root and cyclic edges without changing either task lifecycle', async () => {
    const store = await registry();
    const a = await store.observe(observation({ providerTaskId: 'a', parent: { kind: 'session', sessionId: root } }));
    const b = await store.observe(observation({ providerTaskId: 'b', parent: { kind: 'task', rootSessionId: root, identity: { provider: 'claude', ownerSessionId: 'owner-a', providerTaskId: 'a', executionId: 'run-1' } } }));
    const cycle = await store.observe(observation({ providerTaskId: 'a', parent: { kind: 'task', rootSessionId: root, identity: { provider: 'claude', ownerSessionId: 'owner-a', providerTaskId: 'b', executionId: 'run-1' } }, summary: { taskId: 'a', kind: 'subagent', label: 'a', state: 'ok' } }));
    expect(cycle.parent).toBeNull();
    expect(store.get(b.ref)?.summary.state).toBe('running');
    const cross = await store.observe(observation({ providerTaskId: 'cross', parent: { kind: 'task', rootSessionId: 'another-root', identity: { provider: 'claude', providerTaskId: 'x', executionId: 'x' } } }));
    expect(cross.parent).toBeNull();
    expect(store.get(a.ref)?.summary.state).toBe('ok');
  });

  it('walks deep parent chains iteratively without a depth cap', async () => {
    const store = await registry({ persist: async () => {} });
    let previous: { provider: string; ownerSessionId: string; providerTaskId: string; executionId: string } | undefined;
    let leaf;
    for (let index = 0; index < 300; index++) {
      const providerTaskId = `deep-${index}`;
      leaf = await store.observe(observation({ providerTaskId, executionId: providerTaskId, parent: previous && { kind: 'task', rootSessionId: root, identity: previous } }));
      previous = { provider: 'claude', ownerSessionId: 'owner-a', providerTaskId, executionId: providerTaskId };
    }
    expect(leaf!.parentage).toBe('verified');
    expect(store.list(root, { limit: 1_000 }).nodes).toHaveLength(300);
  });

  it('uses immutable root-bound expiring snapshots and truthful coverage', async () => {
    let clock = 0; const store = await registry({ now: () => clock, newId: (() => { let n = 0; return () => `s${++n}`; })(), snapshotTtlMs: 10 });
    for (let index = 0; index < 3; index++) await store.observe(observation({ providerTaskId: String(index), executionId: String(index) }));
    await store.setDiscoveryComplete(root, true);
    const first = store.list(root, { limit: 2 });
    await store.observe(observation({ providerTaskId: 'later', executionId: 'later' }));
    await store.setDiscoveryComplete(root, false);
    const second = store.list(root, { cursor: first.nextCursor! });
    expect(second.nodes).toHaveLength(1);
    expect(second.snapshotRevision).toBe(first.snapshotRevision);
    expect(second.discoveryComplete).toBe(true);
    expect(Number(store.list(root).snapshotRevision)).toBeGreaterThan(Number(first.snapshotRevision));
    const tampered = Buffer.from(JSON.stringify({ id: JSON.parse(Buffer.from(first.nextCursor!, 'base64url').toString('utf8')).id, offset: 999 }), 'utf8').toString('base64url');
    expect(() => store.list(root, { cursor: tampered })).toThrow(TaskRegistryError);
    expect(() => store.list('other', { cursor: first.nextCursor! })).toThrow(TaskRegistryError);
    clock = 11;
    expect(() => store.list(root, { cursor: first.nextCursor! })).toThrow(TaskRegistryError);
    expect(store.list(root).discoveryComplete).toBe(false);
    await store.setDiscoveryComplete(root, true);
    expect(store.list(root).discoveryComplete).toBe(true);
  });

  it('serializes writes, never rolls revisions back, and publishes only after persistence', async () => {
    const events: string[] = []; let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; }); let writes = 0;
    const store = await registry({ persist: async (path, contents) => { writes++; if (writes === 1) await gate; await writeFile(path, contents); } });
    store.subscribe((event) => events.push(`${event.type}:${event.revision}`));
    store.subscribe(() => { throw new Error('consumer failed'); });
    store.subscribe((event) => { event.ref.taskKey = 'tampered-by-consumer'; });
    const one = store.observe(observation({ providerTaskId: '1', executionId: '1' }));
    const two = store.observe(observation({ providerTaskId: '2', executionId: '2' }));
    await Promise.resolve(); expect(events).toEqual([]); expect(store.list(root).nodes).toEqual([]); release();
    const [a, b] = await Promise.all([one, two]);
    expect(Number(b.revision)).toBeGreaterThan(Number(a.revision)); expect(events).toEqual(['updated:1', 'updated:2']);
    expect(store.get(a.ref)?.ref.taskKey).toBe(a.ref.taskKey);
    const failing = await registry({ persist: async () => { throw new Error('disk full'); } });
    await expect(failing.observe(observation())).rejects.toThrow('disk full');
    expect(failing.list(root).nodes).toEqual([]);
  });

  it('expires unseen live claims atomically without changing retained task history', async () => {
    let fail = false;
    const events: string[] = [];
    const store = await registry({ persist: async (path, contents) => { if (fail) throw new Error('disk full'); await writeFile(path, contents); } });
    store.subscribe((event) => events.push(`${event.type}:${event.ref.taskKey}`));
    const live = await store.observe(observation({ observation: 'live', control: { canStop: true, canOpenTranscript: true, stopScope: 'task' } }));
    const historical = await store.observe(observation({ providerTaskId: 'history', executionId: 'history', observation: 'historical', control: { canStop: false, canOpenTranscript: true, stopScope: 'unknown' } }));
    events.length = 0;
    fail = true;
    await expect(store.expireUnseen(root, [])).rejects.toThrow('disk full');
    expect(store.get(live.ref)?.observation).toBe('live');
    expect(store.get(live.ref)?.control.canStop).toBe(true);
    expect(events).toEqual([]);

    fail = false;
    await expect(store.expireUnseen(root, [])).resolves.toBe(true);
    expect(store.get(live.ref)?.summary.state).toBe('running');
    expect(store.get(live.ref)?.observation).toBe('unknown');
    expect(store.get(live.ref)?.control).toEqual({ canStop: false, canOpenTranscript: true, stopScope: 'unknown' });
    expect(store.get(historical.ref)?.observation).toBe('historical');
    const revision = store.get(live.ref)!.revision;
    await expect(store.expireUnseen(root, [])).resolves.toBe(false);
    expect(store.get(live.ref)?.revision).toBe(revision);
  });

  it('rejects corrupt or newer stores without overwriting them', async () => {
    const store = await registry();
    await writeFile(store.path, '{ bad');
    const corrupt = new TaskRegistry(store.path);
    await expect(corrupt.load()).rejects.toMatchObject({ code: 'TaskRegistryCorrupt' });
    await expect(corrupt.observe(observation())).rejects.toThrow('must load successfully');
    expect(await readFile(store.path, 'utf8')).toBe('{ bad');
    await writeFile(store.path, JSON.stringify({ version: 99, nextTaskId: 1, nextRevision: 0, discoveryComplete: {}, nodes: [] }));
    const blocked = new TaskRegistry(store.path);
    await expect(blocked.load()).rejects.toMatchObject({ code: 'TaskRegistrySchemaTooNew' });
    await expect(blocked.observe(observation())).rejects.toThrow('must load successfully');
    await expect(store.load()).rejects.toThrow('exactly once');
  });

  it('rejects unpersistable observation evidence and exhausted durable counters', async () => {
    const store = await registry();
    await expect(store.observe(observation({ executionId: '' }))).rejects.toThrow('valid provider-qualified evidence');
    await expect(store.observe(observation({ summary: { taskId: 'bad', kind: 'subagent', label: 'bad', state: 'invented' as never } }))).rejects.toThrow('valid provider-qualified evidence');
    await store.observe(observation());
    const contents = JSON.parse(await readFile(store.path, 'utf8')) as { nextRevision: number };
    contents.nextRevision = Number.MAX_SAFE_INTEGER;
    await writeFile(store.path, JSON.stringify(contents));
    const exhausted = new TaskRegistry(store.path);
    await expect(exhausted.load()).rejects.toThrow('revision counter exhausted');
    await expect(exhausted.observe(observation())).rejects.toThrow('must load successfully');
  });

  it('treats opaque root names as own coverage keys', async () => {
    const store = await registry();
    await store.setDiscoveryComplete('constructor', true);
    await store.setDiscoveryComplete('__proto__', true);
    expect(store.list('constructor').discoveryComplete).toBe(true);
    expect(store.list('__proto__').discoveryComplete).toBe(true);
    expect(store.list('toString').discoveryComplete).toBe(false);
  });

  it('captures the validated observation before queued callers can mutate it', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const store = await registry({ persist: async (path, contents) => { await gate; await writeFile(path, contents); } });
    const sighting = observation();
    const pending = store.upsert(sighting);
    await Promise.resolve();
    sighting.executionId = '';
    release();
    const stored = await pending;
    expect(stored.executionId).toBe('run-1');
    expect(store.get(stored.ref)?.executionId).toBe('run-1');
  });

  it('retains parentage when a routine observation omits parent, and restores a tombstoned ancestor stub', async () => {
    const store = await registry();
    const parent = await store.observe(observation({ providerTaskId: 'parent', executionId: 'parent', parent: { kind: 'session', sessionId: root } }));
    const child = await store.observe(observation({ providerTaskId: 'child', executionId: 'child', parent: { kind: 'task', rootSessionId: root, identity: { provider: 'claude', ownerSessionId: 'owner-a', providerTaskId: 'parent', executionId: 'parent' } } }));
    await store.observe(observation({ providerTaskId: 'child', executionId: 'child', summary: { taskId: 'child', kind: 'subagent', label: 'child', state: 'ok' } }));
    expect(store.get(child.ref)?.parent).toEqual({ kind: 'task', ref: parent.ref });
    await store.remove(parent.ref);
    const independent = await store.observe(observation({ providerTaskId: 'independent', executionId: 'independent' }));
    await store.remove(independent.ref);
    await store.observe(observation({ providerTaskId: 'new-child', executionId: 'new-child', parent: { kind: 'task', rootSessionId: root, identity: { provider: 'claude', ownerSessionId: 'owner-a', providerTaskId: 'independent', executionId: 'independent' } } }));
    expect(store.list(root).nodes.some((node) => node.ref.taskKey === independent.ref.taskKey)).toBe(true);
  });
});
