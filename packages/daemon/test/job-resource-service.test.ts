import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { JobResourceError, JobResourceService, ownerIdFor, type JobResourcePorts, type ResourceInventory } from '../src/job-resource-service.js';
import { MAX_OWNER_OUTPUT_GRANT_BYTES, type OutputGrant } from '../src/job-output-budget.js';

const roots: string[] = [];
function root() { const value = mkdtempSync(join(tmpdir(), 'sessionplane-resource-service-')); roots.push(value); return value; }
afterEach(() => { for (const value of roots.splice(0)) rmSync(value, { recursive: true, force: true }); });

function fixture(inventory: ResourceInventory) {
  const grants = new Map<string, OutputGrant>(); let nonce = 0; const maintained: Array<{ owner: string; cap: number }> = [];
  const ledger = {
    snapshot: async () => ({ grants: [...grants.values()], reservedBytes: [...grants.values()].reduce((sum, grant) => sum + grant.bytes, 0) }),
    get: async (id: string) => grants.get(id),
    reserve: async (request: { ownerId: string; identity: string; bytes: number }) => { const prior = grants.get(request.ownerId); if (prior) { if (prior.identity === request.identity && prior.bytes === request.bytes) return prior; throw new Error('conflict'); } const grant = { ...request, token: `00000000-0000-4000-8000-${String(++nonce).padStart(12, '0')}`, generation: 1 }; grants.set(request.ownerId, grant); return grant; },
    reconcileLegacy: async (request: { ownerId: string; identity: string; bytes: number }) => ledger.reserve(request),
    release: async ({ grant }: { grant: OutputGrant }) => { const current = grants.get(grant.ownerId); if (!current || current.token !== grant.token || current.generation !== grant.generation) throw new Error('foreign'); grants.delete(grant.ownerId); },
  };
  const ports: JobResourcePorts = { ledger, inventory: async () => inventory, maintain: async ({ owner, capBytes }) => { maintained.push({ owner: owner.jobId, cap: capBytes }); return { durableCapBytes: capBytes, retainedBytes: Math.min(owner.retainedBytes, capBytes) }; }, newId: () => `job-${++nonce}`, newNonce: () => `nonce-${String(++nonce).padStart(40, '0')}` };
  return { ports, grants, maintained };
}
const legacy = (jobId: string, identity = `managed:${jobId}`) => ({ jobId, kind: 'managed' as const, identity, retainedBytes: 0, durableCapBytes: MAX_OWNER_OUTPUT_GRANT_BYTES, verified: true, reachable: true });

describe('job resource service', () => {
  it('blocks capture until complete verified inventory and preserves orphan ledger grants', async () => {
    const blocked = fixture({ complete: false, ledgerPresent: true, owners: [] });
    await expect(new JobResourceService(root(), blocked.ports).initialize()).rejects.toBeInstanceOf(JobResourceError);
    const orphan = fixture({ complete: true, ledgerPresent: true, owners: [] });
    await orphan.ports.ledger.reserve({ ownerId: ownerIdFor('orphan'), identity: 'managed:orphan', bytes: MAX_OWNER_OUTPUT_GRANT_BYTES });
    const service = new JobResourceService(root(), orphan.ports); await service.initialize();
    expect((await orphan.ports.ledger.snapshot()).reservedBytes).toBe(MAX_OWNER_OUTPUT_GRANT_BYTES);
  });

  it('treats missing ledger plus owners as migration, maintains before granting, and resumes the durable plan', async () => {
    const inventory: ResourceInventory = { complete: true, ledgerPresent: false, owners: [legacy('a'), legacy('b')] };
    const f = fixture(inventory); let calls = 0;
    f.ports.maintain = async ({ owner, capBytes }) => { f.maintained.push({ owner: owner.jobId, cap: capBytes }); if (++calls === 2) throw new Error('owner unreachable'); return { durableCapBytes: capBytes, retainedBytes: 0 }; };
    const directory = root(); await expect(new JobResourceService(directory, f.ports).initialize()).rejects.toMatchObject({ code: 'Unavailable' });
    expect(f.maintained[0]!.cap).toBe(MAX_OWNER_OUTPUT_GRANT_BYTES);
    calls = 0; f.ports.maintain = async ({ owner, capBytes }) => ({ durableCapBytes: capBytes, retainedBytes: 0 });
    const resumed = new JobResourceService(directory, f.ports); await resumed.initialize();
    expect(resumed.isReady).toBe(true);
    expect((await f.ports.ledger.snapshot()).grants).toHaveLength(2);
  });

  it('refuses unverified legacy owners and inconsistent ledger ownership', async () => {
    const unsafe = fixture({ complete: true, ledgerPresent: false, owners: [{ ...legacy('a'), verified: false }] });
    await expect(new JobResourceService(root(), unsafe.ports).initialize()).rejects.toMatchObject({ code: 'Unavailable' });
    const inconsistent = fixture({ complete: true, ledgerPresent: true, owners: [legacy('a')] });
    await inconsistent.ports.ledger.reserve({ ownerId: ownerIdFor('a'), identity: 'managed:other', bytes: MAX_OWNER_OUTPUT_GRANT_BYTES });
    await expect(new JobResourceService(root(), inconsistent.ports).initialize()).rejects.toMatchObject({ code: 'Conflict' });
  });

  it('recloses the gate after failed reinitialization and validates every granted owner', async () => {
    const inventory: ResourceInventory = { complete: true, ledgerPresent: true, owners: [legacy('a')] };
    const f = fixture(inventory); await f.ports.ledger.reserve({ ownerId: ownerIdFor('a'), identity: 'managed:a', bytes: MAX_OWNER_OUTPUT_GRANT_BYTES });
    const service = new JobResourceService(root(), f.ports); await service.initialize();
    inventory.owners[0]!.reachable = false;
    await expect(service.initialize()).rejects.toMatchObject({ code: 'Unavailable' });
    await expect(service.reserveCapture({ kind: 'managed', logs: true })).rejects.toMatchObject({ code: 'Unavailable' });
  });

  it('rejects corrupt plans before a consistent-ledger fast path and non-finite maintenance proof', async () => {
    const directory = root(); writeFileSync(join(directory, 'job-output-migration.json'), '{bad');
    const f = fixture({ complete: true, ledgerPresent: true, owners: [] });
    await expect(new JobResourceService(directory, f.ports).initialize()).rejects.toMatchObject({ code: 'Unavailable' });
    const migration = fixture({ complete: true, ledgerPresent: false, owners: [legacy('a')] });
    migration.ports.maintain = async () => ({ durableCapBytes: Number.NaN, retainedBytes: 0 });
    await expect(new JobResourceService(root(), migration.ports).initialize()).rejects.toMatchObject({ code: 'Conflict' });
  });

  it('recovers a migration plan committed before its directory sync without changing its share', async () => {
    const inventory: ResourceInventory = { complete: true, ledgerPresent: false, owners: [legacy('a'), legacy('b')] };
    const f = fixture(inventory); const directory = root(); let fault = true;
    await expect(new JobResourceService(directory, f.ports, { faults: { afterPlanRename: () => { if (fault) throw new Error('crash'); } } }).initialize()).rejects.toMatchObject({ code: 'Unavailable' });
    fault = false;
    await new JobResourceService(directory, f.ports).initialize();
    expect((await f.ports.ledger.snapshot()).grants.map((grant) => grant.bytes)).toEqual([MAX_OWNER_OUTPUT_GRANT_BYTES, MAX_OWNER_OUTPUT_GRANT_BYTES]);
  });

  it('preallocates bounded stable capture identity before reserve and retains ambiguous effects', async () => {
    const f = fixture({ complete: true, ledgerPresent: true, owners: [] }); const service = new JobResourceService(root(), f.ports); await service.initialize();
    const reservation = await service.reserveCapture({ kind: 'managed', logs: true, jobId: 'known-job' });
    expect(reservation).toMatchObject({ jobId: 'known-job', ownerId: ownerIdFor('known-job'), identity: expect.stringMatching(/^managed:nonce-[A-Za-z0-9_-]{40,}$/), grant: { bytes: MAX_OWNER_OUTPUT_GRANT_BYTES }, effectBoundary: 'before-effect' });
    reservation.markEffectBoundary();
    await expect(reservation.rollbackProvablyNotStarted()).rejects.toMatchObject({ code: 'Conflict' });
    expect(await f.ports.ledger.get(reservation.ownerId)).toEqual(reservation.grant);
  });

  it('releases only a provably unused pre-effect reservation and admits no-log zero grants', async () => {
    const f = fixture({ complete: true, ledgerPresent: true, owners: [] }); const service = new JobResourceService(root(), f.ports); await service.initialize();
    const empty = await service.reserveCapture({ kind: 'observed', logs: false, jobId: 'no-log' });
    expect(empty.grant.bytes).toBe(0); await empty.rollbackProvablyNotStarted();
    expect(await f.ports.ledger.get(empty.ownerId)).toBeUndefined();
  });

  it('makes rollback terminal before its asynchronous release so an effect cannot race it', async () => {
    const f = fixture({ complete: true, ledgerPresent: true, owners: [] }); const service = new JobResourceService(root(), f.ports); await service.initialize();
    const reservation = await service.reserveCapture({ kind: 'managed', logs: true }); let release!: () => void;
    f.ports.ledger.release = async () => new Promise<void>((resolve) => { release = resolve; });
    const rollback = reservation.rollbackProvablyNotStarted();
    expect(() => reservation.markEffectBoundary()).toThrow(JobResourceError);
    release(); await rollback;
  });

  it('reclaims only the exact pre-effect grant when reserve reports after its durable write', async () => {
    const f = fixture({ complete: true, ledgerPresent: true, owners: [] }); const reserve = f.ports.ledger.reserve;
    f.ports.ledger.reserve = async (request) => { await reserve(request); throw new Error('after rename'); };
    const service = new JobResourceService(root(), f.ports); await service.initialize();
    await expect(service.reserveCapture({ kind: 'observed', logs: true, jobId: 'uncertain' })).rejects.toThrow('after rename');
    expect(await f.ports.ledger.get(ownerIdFor('uncertain'))).toBeUndefined();
  });

  it('keeps a post-write grant charged when its exact cleanup cannot be proved', async () => {
    const f = fixture({ complete: true, ledgerPresent: true, owners: [] }); const reserve = f.ports.ledger.reserve;
    f.ports.ledger.reserve = async (request) => { await reserve(request); throw new Error('after rename'); };
    f.ports.ledger.release = async () => { throw new Error('release uncertain'); };
    const service = new JobResourceService(root(), f.ports); await service.initialize();
    await expect(service.reserveCapture({ kind: 'observed', logs: true, jobId: 'uncertain' })).rejects.toThrow('after rename');
    expect(await f.ports.ledger.get(ownerIdFor('uncertain'))).toMatchObject({ identity: expect.stringMatching(/^observed:nonce-[A-Za-z0-9_-]{40,}$/) });
  });
});
