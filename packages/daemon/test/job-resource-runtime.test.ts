import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { JobOutputBudget } from '../src/job-output-budget.js';
import { JobOutputStore } from '../src/job-output-store.js';
import { JobRegistry } from '../src/job-registry.js';
import { JobResourceRuntime } from '../src/job-resource-runtime.js';
import { ownerIdFor } from '../src/job-resource-service.js';

const homes: string[] = [];
afterEach(async () => { await Promise.all(homes.splice(0).map(async (home) => (await import('node:fs/promises')).rm(home, { recursive: true, force: true }))); });
const nonce = (tail: string) => `nonce-${tail.padEnd(40, 'x')}`;
async function fixture() {
  const home = await mkdtemp(join(tmpdir(), 'vsagent-resource-runtime-')); homes.push(home);
  const registry = new JobRegistry(home); await registry.load(); const output = new JobOutputStore(home); await output.load();
  return { home, registry, output };
}
async function observed(registry: JobRegistry, id: string, state: 'running' | 'lost' = 'running') {
  return registry.create({ jobId: id, kind: 'adopted-process', ownership: 'observed', label: id, provenance: { createdBy: 'user' }, process: { pid: 42, procStart: 'observed-start', verifiedAt: '2026-01-01T00:00:00.000Z' }, state });
}
async function managed(registry: JobRegistry, id: string, state: 'running' | 'lost' = 'running') {
  return registry.create({ jobId: id, kind: 'shell', ownership: 'managed', label: id, provenance: { createdBy: 'user' }, state });
}
async function marker(home: string, id: string, value: unknown, file: 'supervisor-owner.json' | 'observed-source.json') {
  const dir = join(home, 'jobs', id); await mkdir(dir, { recursive: true, mode: 0o700 }); await writeFile(join(dir, file), JSON.stringify(value), { mode: 0o600 });
}

describe('job resource runtime', () => {
  it('authenticates mixed managed and observed owners before ledger migration', async () => {
    const { home, registry, output } = await fixture(); await managed(registry, 'managed'); await observed(registry, 'observed');
    const managedNonce = nonce('managed'); const observedNonce = nonce('observed');
    await marker(home, 'managed', { version: 2, jobId: 'managed', nonce: managedNonce }, 'supervisor-owner.json');
    await marker(home, 'observed', { version: 1, owner: { identity: `observed:${observedNonce}`, pid: 42, procStart: 'observed-start' } }, 'observed-source.json');
    const connect = vi.fn(async () => ({ maintainOwner: async (cap?: number) => ({ jobId: 'managed', nonce: managedNonce, capBytes: cap ?? 8 * 1024 * 1024, retainedBytes: 0, generation: 1, drained: false }) }));
    const runtime = new JobResourceRuntime(home, registry, output, { connectManaged: connect }); await runtime.initialize();
    expect((await runtime.ledger.snapshot()).grants.map((grant) => grant.identity).sort()).toEqual([`managed:${managedNonce}`, `observed:${observedNonce}`].sort());
    expect(connect).toHaveBeenCalledWith(join(home, 'jobs', 'managed', 'supervisor.json'));
  });

  it('keeps the durable migration plan across restart after each owner boundary', async () => {
    const { home, registry, output } = await fixture(); await observed(registry, 'a'); await observed(registry, 'b');
    await marker(home, 'a', { version: 1, owner: { identity: `observed:${nonce('a')}`, pid: 42, procStart: 'observed-start' } }, 'observed-source.json');
    await marker(home, 'b', { version: 1, owner: { identity: `observed:${nonce('b')}`, pid: 42, procStart: 'observed-start' } }, 'observed-source.json');
    let calls = 0; const original = output.maintainOwner.bind(output);
    vi.spyOn(output, 'maintainOwner').mockImplementation(async (id, cap) => { if (++calls === 2) throw new Error('offline'); return original(id, cap); });
    await expect(new JobResourceRuntime(home, registry, output).initialize()).rejects.toMatchObject({ code: 'Unavailable' });
    vi.restoreAllMocks(); const restartedOutput = new JobOutputStore(home); await restartedOutput.load(); const restarted = new JobResourceRuntime(home, registry, restartedOutput); await restarted.initialize();
    expect((await restarted.ledger.snapshot()).grants).toHaveLength(2);
  });

  it('treats terminal orphan markers and unreachable descriptors as incomplete owners', async () => {
    const { home, registry, output } = await fixture(); await managed(registry, 'terminal', 'lost');
    await marker(home, 'terminal', { version: 2, jobId: 'terminal', nonce: nonce('terminal') }, 'supervisor-owner.json');
    await marker(home, 'orphan', { version: 2, jobId: 'orphan', nonce: nonce('orphan') }, 'supervisor-owner.json');
    const runtime = new JobResourceRuntime(home, registry, output, { connectManaged: async () => { throw new Error('unreachable'); } });
    expect(await runtime.inventory()).toMatchObject({ complete: false, owners: expect.arrayContaining([expect.objectContaining({ jobId: 'terminal', reachable: false }), expect.objectContaining({ jobId: 'orphan', verified: true, reachable: false })]) });
    await expect(runtime.initialize()).rejects.toMatchObject({ code: 'Unavailable' });
    const budget = new JobOutputBudget(home); await budget.reserve({ ownerId: ownerIdFor('orphan'), identity: `managed:${nonce('orphan')}`, bytes: 0 });
    expect(await budget.get(ownerIdFor('orphan'))).toBeDefined();
  });

  it('does not mistake a missing ledger or registry-only observed record for an empty pool', async () => {
    const { home, registry, output } = await fixture(); await managed(registry, 'legacy');
    const runtime = new JobResourceRuntime(home, registry, output);
    await expect(runtime.initialize()).rejects.toMatchObject({ code: 'Unavailable' });
    expect(runtime.service.isReady).toBe(false);
  });

  it('upgrades a paused legacy observed source once and preserves its identity after restart', async () => {
    const { home, registry, output } = await fixture(); await observed(registry, 'legacy-observed');
    await marker(home, 'legacy-observed', { version: 1, log: { path: '/safe/log', roots: ['/safe'], dev: 1, ino: 2, offset: 3 } }, 'observed-source.json');
    const first = new JobResourceRuntime(home, registry, output); const inventory = await first.inventory();
    expect(inventory.complete).toBe(true);
    const sourcePath = join(home, 'jobs', 'legacy-observed', 'observed-source.json'); const upgraded = JSON.parse(await readFile(sourcePath, 'utf8'));
    expect(upgraded.owner).toMatchObject({ identity: expect.stringMatching(/^observed:/), pid: 42, procStart: 'observed-start' });
    const restartedOutput = new JobOutputStore(home); await restartedOutput.load(); await new JobResourceRuntime(home, registry, restartedOutput).inventory();
    expect(JSON.parse(await readFile(sourcePath, 'utf8')).owner.identity).toBe(upgraded.owner.identity);
  });

  it('upgrades a no-log observed record without inventing process control', async () => {
    const { home, registry, output } = await fixture(); await observed(registry, 'legacy-no-log', 'lost');
    const runtime = new JobResourceRuntime(home, registry, output); await runtime.inventory();
    const source = JSON.parse(await readFile(join(home, 'jobs', 'legacy-no-log', 'observed-source.json'), 'utf8'));
    expect(source).toMatchObject({ version: 1, owner: { identity: expect.stringMatching(/^observed:/), pid: 42, procStart: 'observed-start' } });
    expect(source.log).toBeUndefined();
  });

  it('retains the observed identity after a post-rename durability fault', async () => {
    const { home, registry, output } = await fixture(); await observed(registry, 'faulted-observed'); let fail = true;
    const faulted = new JobResourceRuntime(home, registry, output, { faults: { afterObservedSourceRename: () => { if (fail) throw new Error('directory sync interrupted'); } } });
    expect((await faulted.inventory()).complete).toBe(false);
    const sourcePath = join(home, 'jobs', 'faulted-observed', 'observed-source.json'); const identity = JSON.parse(await readFile(sourcePath, 'utf8')).owner.identity;
    fail = false; const restartedOutput = new JobOutputStore(home); await restartedOutput.load(); const resumed = new JobResourceRuntime(home, registry, restartedOutput); expect((await resumed.inventory()).complete).toBe(true);
    expect(JSON.parse(await readFile(sourcePath, 'utf8')).owner.identity).toBe(identity);
  });

  it('gates a managed marker that contradicts observed registry ownership', async () => {
    const { home, registry, output } = await fixture(); await observed(registry, 'contradiction'); const managedNonce = nonce('contradiction');
    await marker(home, 'contradiction', { version: 2, jobId: 'contradiction', nonce: managedNonce }, 'supervisor-owner.json');
    const connect = vi.fn(async () => ({ maintainOwner: async () => ({ jobId: 'contradiction', nonce: managedNonce, capBytes: 0, retainedBytes: 0, generation: 1, drained: false }) }));
    const inventory = await new JobResourceRuntime(home, registry, output, { connectManaged: connect }).inventory();
    expect(inventory.complete).toBe(false); expect(connect).not.toHaveBeenCalled();
  });

  it('gates descriptor-only and output-only safe job directories', async () => {
    const { home, registry, output } = await fixture();
    // Ordinary directories with durable-looking files are still unclassified
    // owner namespaces until a marker proves what owns them.
    await mkdir(join(home, 'jobs', 'output-only'), { recursive: true }); await writeFile(join(home, 'jobs', 'output-only', 'output-state.json'), '{}');
    await mkdir(join(home, 'jobs', 'descriptor-only'), { recursive: true }); await writeFile(join(home, 'jobs', 'descriptor-only', 'supervisor.json'), '{}');
    const inventory = await new JobResourceRuntime(home, registry, output).inventory();
    expect(inventory.complete).toBe(false);
  });

  it('bounds the directory walk including ignored entries', async () => {
    const { home, registry, output } = await fixture(); const root = join(home, 'jobs'); await mkdir(root, { recursive: true });
    await Promise.all(Array.from({ length: 129 }, (_, index) => mkdir(join(root, `!ignored-${index}`))));
    expect((await new JobResourceRuntime(home, registry, output).inventory()).complete).toBe(false);
  });
});
