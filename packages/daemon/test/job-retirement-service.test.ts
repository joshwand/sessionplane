import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { JobRegistry } from '../src/job-registry.js';
import { JobRetirementService, type JobRetirementPorts, type RetirementResource } from '../src/job-retirement-service.js';
import type { OutputGrant } from '../src/job-output-budget.js';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'sessionplane-retirement-service-')); roots.push(root); let now = new Date('2026-01-01T00:00:00.000Z');
  const registry = new JobRegistry(root, { now: () => now }); await registry.load();
  await registry.create({ jobId: 'expired', kind: 'shell', ownership: 'managed', label: 'expired', provenance: { createdBy: 'user', sessionId: 'root' }, state: 'exited' }); now = new Date('2026-01-09T00:00:00.000Z');
  const grant: OutputGrant = { ownerId: `job:${createHash('sha256').update('expired').digest('hex')}`, identity: 'managed:nonce', bytes: 8, token: '00000000-0000-4000-8000-000000000000', generation: 1 };
  const resource: RetirementResource = { identity: grant.identity, grant }; const calls: string[] = []; let fail = ''; let grantPresent = true;
  const ports: JobRetirementPorts = {
    resource: async (jobId) => jobId === 'expired' ? resource : undefined,
    currentGrant: async () => grantPresent ? grant : undefined,
    quiesce: async () => { calls.push('quiesce'); }, retireOwner: async () => { calls.push('owner'); return { kind: 'retired' }; },
    invalidate: async () => { calls.push('invalidate'); if (fail === 'invalidate') throw new Error('invalidate'); },
    retireReceipts: async () => { calls.push('receipts'); }, deleteQuarantine: async (path) => { calls.push('delete'); await rm(path, { recursive: true, force: true }); },
    release: async () => { calls.push('release'); if (fail === 'release') throw new Error('release'); grantPresent = false; },
  };
  return { root, registry, ports, calls, setFail: (value: string) => { fail = value; } };
}

describe('JobRetirementService', () => {
  it('retires a verified expired owner before quarantine, cleanup, exact release, and final journal removal', async () => {
    const f = await fixture(); const service = new JobRetirementService(f.root, f.registry, f.ports);
    await expect(service.runOne()).resolves.toBe(true);
    expect(f.calls).toEqual(['quiesce', 'owner', 'invalidate', 'receipts', 'delete', 'release']);
    expect(f.registry.list().jobs).toEqual([]); expect(f.registry.retirementIntents()).toEqual([]);
    await expect(f.registry.create({ jobId: 'expired', kind: 'shell', ownership: 'managed', label: 'new', provenance: { createdBy: 'user', sessionId: 'root' } })).resolves.toBeDefined();
  });

  it('persists owner proof and resumes after a post-quarantine cleanup failure without retiring again', async () => {
    const f = await fixture(); f.setFail('invalidate');
    await expect(new JobRetirementService(f.root, f.registry, f.ports).runOne()).rejects.toThrow('invalidate');
    expect(f.registry.get('expired')).toBeUndefined(); expect(f.registry.retirementIntents()).toHaveLength(1);
    f.setFail(''); await expect(new JobRetirementService(f.root, f.registry, f.ports).runOne()).resolves.toBe(true);
    expect(f.calls.filter((call) => call === 'owner')).toHaveLength(1); expect(f.calls.at(-1)).toBe('release');
    expect(f.registry.retirementIntents()).toEqual([]);
  });

  it('keeps the quarantine and registry journal charged when release fails, then retries only release and finish', async () => {
    const f = await fixture(); f.setFail('release');
    await expect(new JobRetirementService(f.root, f.registry, f.ports).runOne()).rejects.toThrow('release');
    expect(f.registry.retirementIntents()).toHaveLength(1);
    f.setFail(''); await new JobRetirementService(f.root, f.registry, f.ports).runOne();
    expect(f.calls.filter((call) => call === 'owner')).toHaveLength(1); expect(f.calls.filter((call) => call === 'delete')).toHaveLength(1);
  });

  it('recognizes an absent current grant when release succeeded before its phase journal persisted', async () => {
    const f = await fixture(); const service: any = new JobRetirementService(f.root, f.registry, f.ports); const save = service.save.bind(service); let fail = true;
    service.save = async (journal: unknown) => { if ((journal as any).phase === 'released' && fail) { fail = false; throw new Error('phase save'); } return save(journal); };
    await expect(service.runOne()).rejects.toThrow('phase save');
    await expect(new JobRetirementService(f.root, f.registry, f.ports).runOne()).resolves.toBe(true);
    expect(f.calls.filter((call) => call === 'release')).toHaveLength(1);
  });

  it('keeps an ID reserved across restart when registry cleanup succeeds before coordinator removal', async () => {
    const f = await fixture(); const interrupted: any = new JobRetirementService(f.root, f.registry, f.ports);
    interrupted.remove = async () => { throw new Error('coordinator remove'); };
    await expect(interrupted.runOne()).rejects.toThrow('coordinator remove');
    await expect(f.registry.create({ jobId: 'expired', kind: 'shell', ownership: 'managed', label: 'same-process', provenance: { createdBy: 'user', sessionId: 'root' } })).rejects.toMatchObject({ code: 'JobRegistryInvalid' });
    const restarted = new JobRegistry(f.root); await restarted.load();
    await expect(restarted.create({ jobId: 'expired', kind: 'shell', ownership: 'managed', label: 'new', provenance: { createdBy: 'user', sessionId: 'root' } })).rejects.toMatchObject({ code: 'JobRegistryInvalid' });
    await expect(new JobRetirementService(f.root, restarted, f.ports).runOne()).resolves.toBe(true);
    await expect(restarted.create({ jobId: 'expired', kind: 'shell', ownership: 'managed', label: 'new', provenance: { createdBy: 'user', sessionId: 'root' } })).resolves.toBeDefined();
  });

  it('does not invoke destructive ports for forged quarantine or grant journals', async () => {
    const f = await fixture(); const first: any = new JobRetirementService(f.root, f.registry, { ...f.ports, quiesce: async () => { throw new Error('pause'); } });
    await expect(first.runOne()).rejects.toThrow('pause'); const path = join(f.root, 'job-retirement-service', 'expired.json'); const forged = JSON.parse(await readFile(path, 'utf8')); forged.quarantinePath = '/tmp/foreign'; forged.resource.grant.ownerId = 'job:foreign'; forged.resource.grant.token = 'foreign'; await writeFile(path, JSON.stringify(forged));
    await expect(new JobRetirementService(f.root, f.registry, f.ports).runOne()).resolves.toBe(false);
    expect(f.calls).toEqual([]);
  });

  it('does not recreate a mismatched journal filename as a prepared phase', async () => {
    const f = await fixture(); const first: any = new JobRetirementService(f.root, f.registry, { ...f.ports, quiesce: async () => { throw new Error('pause'); } });
    await expect(first.runOne()).rejects.toThrow('pause'); await rename(join(f.root, 'job-retirement-service', 'expired.json'), join(f.root, 'job-retirement-service', 'wrong.json'));
    await expect(new JobRetirementService(f.root, f.registry, f.ports).runOne()).resolves.toBe(false);
    expect(f.calls).toEqual([]);
  });

  it('does not quiesce a forged released journal before its registry cleanup is rejected', async () => {
    const f = await fixture(); const first: any = new JobRetirementService(f.root, f.registry, { ...f.ports, quiesce: async () => { throw new Error('pause'); } });
    await expect(first.runOne()).rejects.toThrow('pause'); const path = join(f.root, 'job-retirement-service', 'expired.json'); const forged = JSON.parse(await readFile(path, 'utf8')); forged.phase = 'released'; await writeFile(path, JSON.stringify(forged));
    await expect(new JobRetirementService(f.root, f.registry, f.ports).runOne()).resolves.toBe(false);
    expect(f.calls).toEqual([]);
  });

  it('re-quiesces before replaying a quarantined journal and safely repeats delete after its phase save fails', async () => {
    const f = await fixture(); const service: any = new JobRetirementService(f.root, f.registry, f.ports); const save = service.save.bind(service); let fail = true;
    service.save = async (journal: unknown) => { if ((journal as any).phase === 'cleaned' && fail) { fail = false; throw new Error('clean phase'); } return save(journal); };
    await expect(service.runOne()).rejects.toThrow('clean phase'); expect(f.calls).toEqual(['quiesce', 'owner', 'invalidate', 'receipts', 'delete']);
    await new JobRetirementService(f.root, f.registry, f.ports).runOne();
    expect(f.calls.slice(5)).toEqual(['quiesce', 'invalidate', 'receipts', 'delete', 'release']);
  });

  it('replays a proven owner retirement when its phase save fails without advancing to destructive cleanup first', async () => {
    const f = await fixture(); const service: any = new JobRetirementService(f.root, f.registry, f.ports); const save = service.save.bind(service); let fail = true;
    service.save = async (journal: unknown) => { if ((journal as any).phase === 'owner-retired' && fail) { fail = false; throw new Error('owner phase'); } return save(journal); };
    await expect(service.runOne()).rejects.toThrow('owner phase'); expect(f.calls).toEqual(['quiesce', 'owner']);
    await new JobRetirementService(f.root, f.registry, f.ports).runOne();
    expect(f.calls.slice(2, 4)).toEqual(['quiesce', 'owner']);
  });
});
