import { mkdir, readFile, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import { JobRegistry, JobRegistryError, jobRecordPath } from '../src/job-registry.js';

async function home() { return mkdtemp(join(tmpdir(), 'sessionplane-job-registry-')); }
async function store(dir?: string, options: ConstructorParameters<typeof JobRegistry>[1] = {}) { const root = dir ?? await home(); const registry = new JobRegistry(root, { daemonBuild: 'test-build', ...options }); await registry.load(); return { dir: root, registry }; }
const input = (extra: Record<string, unknown> = {}) => ({ jobId: 'job-one', kind: 'shell' as const, ownership: 'managed' as const, label: 'Compile', provenance: { createdBy: 'user' as const, sessionId: 'root' }, ...extra });

describe('JobRegistry', () => {
  it('updates only manual/off sampling while retaining recovered authority and output overlay', async () => {
    const { dir, registry } = await store();
    await registry.create(input({ state: 'exited' }));
    await registry.recordOutput('job-one', { startCursor: 'start', endCursor: 'end', retainedBytes: 3, unreadBytes: 2 });
    const restarted = new JobRegistry(dir); await restarted.load();
    const changed = await restarted.recordSampling('job-one', { mode: 'manual', targetSessionId: 'target-a', sampledCursor: 'cursor-a', lastSampledAt: '2026-01-01T00:00:00.000Z', lastSampleResult: 'ok' });
    expect(changed).toMatchObject({ state: 'exited', control: { canStop: false, canOpenTerminal: false }, output: { endCursor: 'end' }, sampling: { mode: 'manual', targetSessionId: 'target-a', sampledCursor: 'cursor-a', lastSampleResult: 'ok' } });
    const reloaded = new JobRegistry(dir); await reloaded.load();
    expect(reloaded.get('job-one')).toMatchObject({ state: 'exited', output: { endCursor: 'end' }, sampling: { targetSessionId: 'target-a' } });
  });

  it('defaults completion delivery off, persists an eligible opt-in, and restores its projection after recovery', async () => {
    const { dir, registry } = await store();
    const ordinary = await registry.create(input());
    expect(ordinary.completion).toBeUndefined();
    const optedIn = await registry.create(input({ jobId: 'completion', deliverOnExit: true }));
    expect(optedIn.completion).toEqual({ state: 'pending' });
    const changed = await registry.recordCompletion('completion', { state: 'delivered', deliveredAt: '2026-01-01T00:00:00.000Z' });
    expect(changed.completion).toEqual({ state: 'delivered', deliveredAt: '2026-01-01T00:00:00.000Z' });
    const restarted = new JobRegistry(dir); await restarted.load();
    expect(restarted.get('completion')!.completion).toEqual({ state: 'delivered', deliveredAt: '2026-01-01T00:00:00.000Z' });
  });

  it('rejects completion enabling without an origin or for observed jobs, and never enables a legacy record', async () => {
    const { registry } = await store();
    await expect(registry.create(input({ jobId: 'missing-origin', provenance: { createdBy: 'user' }, deliverOnExit: true }))).rejects.toMatchObject({ code: 'JobRegistryProvenanceInvalid' });
    await expect(registry.create(input({ jobId: 'observed', kind: 'adopted-process', ownership: 'observed', deliverOnExit: true }))).rejects.toMatchObject({ code: 'JobRegistryProvenanceInvalid' });
    await registry.create(input());
    await expect(registry.recordCompletion('job-one', { state: 'pending' })).rejects.toMatchObject({ code: 'JobRegistryInvalid' });
  });

  it('validates completion projections and makes an equal update a durable no-op', async () => {
    const { registry } = await store(); await registry.create(input({ deliverOnExit: true }));
    const before = registry.list().snapshotRevision;
    await expect(registry.recordCompletion('job-one', { state: 'pending' })).resolves.toMatchObject({ completion: { state: 'pending' } });
    expect(registry.list().snapshotRevision).toBe(before);
    await expect(registry.recordCompletion('job-one', { state: 'delivered', deliveredAt: 'not-a-time' })).rejects.toMatchObject({ code: 'JobRegistryInvalid' });
  });

  it('clears target-specific sample results on a target switch without changing output', async () => {
    const { registry } = await store(); await registry.create(input());
    await registry.recordOutput('job-one', { startCursor: 'start', endCursor: 'end', retainedBytes: 3, unreadBytes: 2 });
    await registry.recordSampling('job-one', { mode: 'manual', targetSessionId: 'a', sampledCursor: 'a0', lastSampledAt: '2026-01-01T00:00:00.000Z', lastSampleResult: 'ok' });
    await expect(registry.recordSampling('job-one', { mode: 'off', targetSessionId: 'b' })).rejects.toMatchObject({ code: 'JobRegistryInvalid' });
    await expect(registry.recordSampling('job-one', { mode: 'off', targetSessionId: 'b', sampledCursor: 'b0' })).resolves.toMatchObject({ output: { endCursor: 'end' }, sampling: { mode: 'off', targetSessionId: 'b', sampledCursor: 'b0' } });
    expect(registry.get('job-one')!.sampling).not.toHaveProperty('lastSampledAt');
    expect(registry.get('job-one')!.sampling).not.toHaveProperty('lastSampleResult');
  });

  it('does not publish a failed sampling metadata write', async () => {
    const dir = await home(); let fail = false;
    const registry = new JobRegistry(dir, { persist: async (path, contents) => { if (fail) throw new Error('disk'); await writeFile(path, contents); } }); await registry.load(); await registry.create(input());
    fail = true; await expect(registry.recordSampling('job-one', { mode: 'manual', targetSessionId: 'a', sampledCursor: 'a0' })).rejects.toThrow('disk');
    expect(registry.get('job-one')!.sampling.mode).toBe('off');
  });

  it('keeps recovered live jobs unknown and uncontrollable through a sampling-only update', async () => {
    const { dir, registry } = await store(); await registry.create(input()); await registry.recordLifecycle('job-one', { state: 'running' });
    const restarted = new JobRegistry(dir); await restarted.load();
    const changed = await restarted.recordSampling('job-one', { mode: 'manual', targetSessionId: 'target', sampledCursor: 'cursor' });
    expect(changed).toMatchObject({ state: 'unknown', control: { canStop: false, canOpenTerminal: false }, sampling: { targetSessionId: 'target', sampledCursor: 'cursor' } });
  });

  it('drops a forward-compatible periodic interval when explicitly configured manual or off', async () => {
    const { registry } = await store(); await registry.create(input());
    (registry as any).jobs.get('job-one').job.sampling = { mode: 'periodic', intervalMs: 60_000, sampledCursor: 'g0:0' };
    await expect(registry.recordSampling('job-one', { mode: 'manual' })).resolves.toMatchObject({ sampling: { mode: 'manual' } });
    expect(registry.get('job-one')!.sampling).not.toHaveProperty('intervalMs');
  });
  // Capacity admission commits one durable job record per creator.
  it('serializes the shared retained-job ceiling across every creator', async () => {
    const { registry } = await store();
    for (let index = 0; index < 32; index++) await registry.create(input({ jobId: `job-${index}` }));
    await expect(registry.create(input({ jobId: 'job-over-limit' }))).rejects.toMatchObject({ code: 'JobRegistryLimitExceeded' });
  }, 30_000);

  it('persists a terminal expiry intent before hiding the job and blocks its mutations', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z'); const { registry } = await store(undefined, { now: () => now });
    await registry.create(input({ state: 'exited' })); now = new Date('2026-01-09T00:00:00.000Z');
    const intent = await registry.beginRetirement('job-one');
    expect(intent).toMatchObject({ jobId: 'job-one' });
    expect(intent).not.toHaveProperty('revision');
    expect(registry.list().snapshotRevision).toBe('1');
    await expect(registry.recordOutput('job-one', { startCursor: 'a', endCursor: 'b', retainedBytes: 0, unreadBytes: 0 })).rejects.toMatchObject({ code: 'JobRegistryNotFound' });
    await expect(registry.completeRetirement({ ...intent, binding: '0'.repeat(64) }, { kind: 'owner-retired', verifiedAt: now.toISOString() })).rejects.toMatchObject({ code: 'JobRegistryInvalid' });
  });

  it('quarantines retired job records, survives post-rename restart, and frees only a new slot', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z'); const { dir, registry } = await store(undefined, { now: () => now });
    await registry.create(input({ state: 'exited' })); now = new Date('2026-01-09T00:00:00.000Z');
    const intent = await registry.beginRetirement('job-one');
    const removed = await registry.completeRetirement(intent, { kind: 'owner-retired', verifiedAt: now.toISOString() });
    expect(removed).toMatchObject({ type: 'job.removed', jobId: 'job-one', revision: '2' });
    expect(await readFile(join(removed.quarantinePath, 'job.json'), 'utf8')).toContain('job-one');
    expect(registry.list()).toMatchObject({ jobs: [], snapshotRevision: '2' });
    await expect(registry.create(input())).rejects.toMatchObject({ code: 'JobRegistryInvalid' });
    const restarted = new JobRegistry(dir, { now: () => now }); await restarted.load();
    expect(restarted.list()).toMatchObject({ jobs: [], snapshotRevision: '2' });
    await expect(restarted.create(input())).rejects.toMatchObject({ code: 'JobRegistryInvalid' });
    await expect(restarted.completeRetirement(intent, { kind: 'owner-retired', verifiedAt: now.toISOString() })).resolves.toMatchObject({ type: 'job.removed' });
    await rm(removed.quarantinePath, { recursive: true, force: true }); await restarted.finishRetirementCleanup('job-one');
    await expect(restarted.create(input())).resolves.toMatchObject({ jobId: 'job-one' });
    expect(restarted.list().snapshotRevision).toBe('3');
  });

  it('does not start expiry before seven trustworthy terminal days or consume a slot on a failed intent write', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z'); let fail = false; const { registry } = await store(undefined, { now: () => now, retirementPersist: async (path, contents) => { if (fail) throw new Error('disk'); await writeFile(path, contents); } });
    await registry.create(input({ state: 'exited' }));
    await expect(registry.beginRetirement('job-one')).rejects.toMatchObject({ code: 'JobRegistryInvalid' });
    now = new Date('2026-01-09T00:00:00.000Z'); fail = true;
    await expect(registry.beginRetirement('job-one')).rejects.toThrow('disk');
    await expect(registry.recordSampling('job-one', { mode: 'manual', targetSessionId: 'session', sampledCursor: 'g0:0' })).resolves.toBeDefined();
    expect(registry.list().snapshotRevision).toBe('2');
  });

  it('reserves the removal revision immediately before quarantine after unrelated metadata advances', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z'); const { registry } = await store(undefined, { now: () => now });
    await registry.create(input({ state: 'exited' })); now = new Date('2026-01-09T00:00:00.000Z');
    const intent = await registry.beginRetirement('job-one');
    await registry.create(input({ jobId: 'unrelated' }));
    const removed = await registry.completeRetirement(intent, { kind: 'owner-retired', verifiedAt: now.toISOString() });
    expect(removed.revision).toBe('3'); expect(registry.list().snapshotRevision).toBe('3');
  });

  it('binds expiry to a terminal record on disk even after its output projection changes', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z'); const { registry } = await store(undefined, { now: () => now });
    await registry.create(input({ state: 'exited' }));
    await registry.recordOutput('job-one', { startCursor: '0', endCursor: '7', retainedBytes: 7, unreadBytes: 7 });
    now = new Date('2026-01-09T00:00:00.000Z'); const intent = await registry.beginRetirement('job-one');
    await expect(registry.completeRetirement(intent, { kind: 'owner-retired', verifiedAt: now.toISOString() })).resolves.toMatchObject({ revision: '3' });
  });

  it('consumes a failed rename revision and assigns a fresh final removal revision on retry', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z'); let failRename = true;
    const { registry } = await store(undefined, { now: () => now, retirementRename: async (source, destination) => { if (failRename) throw new Error('rename interrupted'); await rename(source, destination); } });
    await registry.create(input({ state: 'exited' })); now = new Date('2026-01-09T00:00:00.000Z'); const intent = await registry.beginRetirement('job-one');
    await expect(registry.completeRetirement(intent, { kind: 'owner-retired', verifiedAt: now.toISOString() })).rejects.toThrow('rename interrupted');
    expect(registry.retirementIntents()[0]).toMatchObject({ revision: '2' });
    await registry.create(input({ jobId: 'unrelated' })); failRename = false;
    await expect(registry.completeRetirement(intent, { kind: 'owner-retired', verifiedAt: now.toISOString() })).resolves.toMatchObject({ revision: '4' });
  });

  it('fences the current process when an intent writer throws after publishing its journal', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z'); let publishThenFail = false;
    const { registry } = await store(undefined, { now: () => now, retirementPersist: async (path, contents) => { await writeFile(path, contents); if (publishThenFail) throw new Error('late disk error'); } });
    await registry.create(input({ state: 'exited' })); now = new Date('2026-01-09T00:00:00.000Z'); publishThenFail = true;
    await expect(registry.beginRetirement('job-one')).rejects.toThrow('late disk error');
    await expect(registry.recordSampling('job-one', { mode: 'manual', targetSessionId: 'session', sampledCursor: 'g0:0' })).rejects.toMatchObject({ code: 'JobRegistryNotFound' });
    expect(registry.retirementIntents()).toHaveLength(1);
  });

  it('binds retirement to the actual source record and keeps cleanup fenced until both locations are absent', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z'); const { dir, registry } = await store(undefined, { now: () => now });
    await registry.create(input({ state: 'exited' })); now = new Date('2026-01-09T00:00:00.000Z');
    const intent = await registry.beginRetirement('job-one');
    const record = join(dir, 'jobs', 'job-one', 'job.json'); await writeFile(record, JSON.stringify({ version: 1, job: { jobId: 'job-one' } }));
    await expect(registry.completeRetirement(intent, { kind: 'owner-retired', verifiedAt: now.toISOString() })).rejects.toMatchObject({ code: 'JobRegistryInvalid' });
    await expect(registry.finishRetirementCleanup('job-one')).rejects.toMatchObject({ code: 'JobRegistryInvalid' });
  });

  it('does not reset revisions when a retirement journal survives without its highwater fence', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z'); const { dir, registry } = await store(undefined, { now: () => now });
    await registry.create(input({ state: 'exited' })); now = new Date('2026-01-09T00:00:00.000Z'); await registry.beginRetirement('job-one');
    await unlink(join(dir, 'jobs', 'revision.json'));
    const restarted = new JobRegistry(dir, { now: () => now }); await restarted.load();
    await expect(restarted.create(input({ jobId: 'another' }))).rejects.toMatchObject({ code: 'JobRegistryInvalid' });
  });

  it('blocks a reset when the jobs root is missing but an intent journal remains', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z'); const { dir, registry } = await store(undefined, { now: () => now });
    await registry.create(input({ state: 'exited' })); now = new Date('2026-01-09T00:00:00.000Z'); await registry.beginRetirement('job-one');
    await rm(join(dir, 'jobs'), { recursive: true, force: true });
    const restarted = new JobRegistry(dir, { now: () => now }); await restarted.load();
    await expect(restarted.create(input({ jobId: 'another' }))).rejects.toMatchObject({ code: 'JobRegistryInvalid' });
  });

  // Each sweep commits many job records and retirement journals with directory fsync.
  it('restores admission after quarantining 32 expired records without reusing their IDs', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z'); const { registry } = await store(undefined, { now: () => now });
    for (let index = 0; index < 32; index++) await registry.create(input({ jobId: `expired-${index}`, state: 'exited' }));
    now = new Date('2026-01-09T00:00:00.000Z');
    for (let index = 0; index < 32; index++) { const intent = await registry.beginRetirement(`expired-${index}`); await registry.completeRetirement(intent, { kind: 'owner-retired', verifiedAt: now.toISOString() }); }
    expect(registry.list().jobs).toEqual([]);
    await expect(registry.create(input({ jobId: 'new-slot' }))).resolves.toMatchObject({ jobId: 'new-slot' });
    await expect(registry.create(input({ jobId: 'expired-0' }))).rejects.toMatchObject({ code: 'JobRegistryInvalid' });
  }, 30_000);

  it('bounds outstanding retirement journals while retaining an existing intent replay at capacity', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z'); const { registry } = await store(undefined, { now: () => now });
    for (let index = 0; index < 32; index++) { now = new Date('2026-01-01T00:00:00.000Z'); await registry.create(input({ jobId: `expired-${index}`, state: 'exited' })); now = new Date('2026-01-09T00:00:00.000Z'); const intent = await registry.beginRetirement(`expired-${index}`); await registry.completeRetirement(intent, { kind: 'owner-retired', verifiedAt: now.toISOString() }); }
    await expect(registry.beginRetirement('expired-0')).resolves.toMatchObject({ jobId: 'expired-0' });
    now = new Date('2026-01-01T00:00:00.000Z'); await registry.create(input({ jobId: 'new-expired', state: 'exited' })); now = new Date('2026-01-09T00:00:00.000Z');
    await expect(registry.beginRetirement('new-expired')).rejects.toMatchObject({ code: 'JobRegistryLimitExceeded' });
  }, 30_000);

  it('finishes a validated cleanup when a prior unlink committed before its directory fsync failed', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z'); const { dir, registry } = await store(undefined, { now: () => now });
    await registry.create(input({ state: 'exited' })); now = new Date('2026-01-09T00:00:00.000Z'); const intent = await registry.beginRetirement('job-one');
    const removed = await registry.completeRetirement(intent, { kind: 'owner-retired', verifiedAt: now.toISOString() });
    await rm(removed.quarantinePath, { recursive: true, force: true }); await unlink(join(dir, 'job-retirements', 'job-one.json'));
    await expect(registry.finishRetirementCleanup('job-one')).resolves.toBeUndefined();
    await expect(registry.create(input())).resolves.toMatchObject({ jobId: 'job-one' });
  });

  it('accepts only bounded regular canonical retirement crash temps', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z'); const { dir, registry } = await store(undefined, { now: () => now });
    await registry.create(input({ state: 'exited' })); now = new Date('2026-01-09T00:00:00.000Z'); await registry.beginRetirement('job-one');
    const temporary = join(dir, 'job-retirements', 'job-one.json.00000000-0000-4000-8000-000000000000.tmp'); await writeFile(temporary, 'partial');
    await expect(new JobRegistry(dir, { now: () => now }).load()).resolves.toBeUndefined();
    await unlink(temporary); await symlink(join(dir, 'job-retirements', 'job-one.json'), temporary);
    await expect(new JobRegistry(dir, { now: () => now }).load()).rejects.toMatchObject({ code: 'JobRegistryInvalid' });
  });

  it('persists immutable creation provenance, lifecycle revisions, and isolated snapshots', async () => {
    let now = 0; const { dir, registry } = await store(undefined, { now: () => new Date(++now * 1_000) });
    const created = await registry.create(input()); const snapshot = registry.list();
    const changed = await registry.recordLifecycle(created.jobId, { state: 'running' });
    expect(snapshot.jobs[0]!.state).toBe('starting');
    expect(snapshot.snapshotRevision).toBe('1'); expect(registry.list().snapshotRevision).toBe('2');
    expect(changed.state).toBe('running');
    const raw = JSON.parse(await readFile(jobRecordPath(dir, created.jobId), 'utf8'));
    expect(raw.creation).toEqual({ daemonBuild: 'test-build', schemaVersion: 1 });
    expect(raw.job.revision).toBe('2'); expect(raw.job.provenance.sessionId).toBe('root');
  });

  it('keeps output projection revisions outside lifecycle audit recovery', async () => {
    const { dir, registry } = await store();
    await registry.create(input());
    await registry.recordOutput('job-one', { startCursor: 'start', endCursor: 'end', retainedBytes: 1, unreadBytes: 1 });
    const restarted = new JobRegistry(dir); await restarted.load();
    expect(restarted.get('job-one')).toMatchObject({ state: 'unknown', output: { endCursor: 'end' } });
    await expect(restarted.recordLifecycle('job-one', { state: 'running' })).resolves.toMatchObject({ state: 'running' });
  });

  it('refuses an output overlay when a loaded job directory is replaced by a symlink', async () => {
    const { dir, registry } = await store();
    await registry.create(input());
    const jobDir = join(dir, 'jobs', 'job-one'); const target = join(dir, 'outside');
    await rm(jobDir, { recursive: true, force: true }); await mkdir(target); await symlink(target, jobDir);
    await expect(registry.recordOutput('job-one', { startCursor: 'start', endCursor: 'end', retainedBytes: 1, unreadBytes: 1 })).rejects.toMatchObject({ code: 'JobRegistryInvalid' });
    await expect(readFile(join(target, 'output-projection.json'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('makes a newer output overlay schema unavailable instead of listing an empty verified registry', async () => {
    const { dir, registry } = await store();
    await registry.create(input());
    await writeFile(join(dir, 'jobs', 'job-one', 'output-projection.json'), JSON.stringify({ version: 2 }));
    const restarted = new JobRegistry(dir);
    await expect(restarted.load()).rejects.toMatchObject({ code: 'JobRegistrySchemaTooNew' });
  });

  it('makes a corrupt output overlay unavailable instead of hiding its valid job', async () => {
    const { dir, registry } = await store();
    await registry.create(input());
    await writeFile(join(dir, 'jobs', 'job-one', 'output-projection.json'), '{bad');
    const restarted = new JobRegistry(dir);
    await expect(restarted.load()).rejects.toMatchObject({ code: 'JobRegistryInvalid' });
  });

  it('validates exact canonical nested-task provenance, then retains it after reload without provider reads', async () => {
    const ref = { rootSessionId: 'root', taskKey: 'canonical' };
    const { dir, registry } = await store(undefined, { provenanceValidator: { hasTask: (root, task) => root === ref.rootSessionId && task.taskKey === ref.taskKey } });
    await expect(registry.create(input({ provenance: { createdBy: 'agent', sessionId: 'root', task: ref } }))).resolves.toMatchObject({ provenance: { task: ref } });
    const restarted = new JobRegistry(dir, { provenanceValidator: { hasTask: () => false } }); await restarted.load();
    expect(restarted.get('job-one')?.provenance.task).toEqual(ref);
    await expect(registry.create(input({ jobId: 'bad', provenance: { createdBy: 'agent', sessionId: 'different', task: ref } }))).rejects.toMatchObject({ code: 'JobRegistryProvenanceInvalid' });
  });

  it('captures create input before an awaited provenance validator can observe caller mutation', async () => {
    let release!: () => void; const gate = new Promise<void>((resolve) => { release = resolve; });
    const { registry } = await store(undefined, { provenanceValidator: { hasTask: async () => { await gate; return true; } } });
    const request = input({ provenance: { createdBy: 'agent', sessionId: 'root', task: { rootSessionId: 'root', taskKey: 'task' } } });
    const pending = registry.create(request); request.label = 'mutated'; release();
    await expect(pending).resolves.toMatchObject({ label: 'Compile' });
  });

  it('does not publish failed metadata writes and permanently consumes their prepared revision', async () => {
    const dir = await home(); let fail = true;
    const registry = new JobRegistry(dir, { persist: async (path, contents) => { if (fail) throw new Error('disk full'); await writeFile(path, contents); } }); await registry.load();
    await expect(registry.create(input())).rejects.toThrow('disk full'); expect(registry.list().jobs).toEqual([]);
    fail = false; const next = await registry.create(input({ jobId: 'job-two' }));
    expect(JSON.parse(await readFile(jobRecordPath(dir, 'job-two'), 'utf8')).job.revision).toBe('2'); expect(next.jobId).toBe('job-two');
  });

  it('keeps a post-rename audit failure canonical and recovers its missing commit on reload', async () => {
    const dir = await home(); let appends = 0;
    const registry = new JobRegistry(dir, { appendAudit: async (path, line) => { appends++; if (appends === 2) throw new Error('interrupted audit'); await writeFile(path, line, { flag: 'a' }); } }); await registry.load();
    await expect(registry.create(input())).resolves.toMatchObject({ jobId: 'job-one' });
    expect(JSON.parse(await readFile(jobRecordPath(dir, 'job-one'), 'utf8')).job.revision).toBe('1');
    await expect(registry.create(input({ jobId: 'job-two' }))).rejects.toMatchObject({ code: 'JobRegistryInvalid' });
    const restarted = new JobRegistry(dir); await restarted.load();
    expect(restarted.get('job-one')).toMatchObject({ state: 'unknown', control: { canStop: false } });
    expect((await readFile(join(dir, 'jobs', 'job-one', 'events.jsonl'), 'utf8')).match(/"type":"commit"/g)).toHaveLength(1);
  });

  it('makes the registry read-only for a conflicting historical audit tuple, even when the latest record matches', async () => {
    const { dir, registry } = await store();
    await registry.create(input());
    await registry.recordLifecycle('job-one', { state: 'running' });

    const auditPath = join(dir, 'jobs', 'job-one', 'events.jsonl');
    const [first] = (await readFile(auditPath, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    await writeFile(auditPath, `\n${JSON.stringify({ ...first, state: 'failed' })}`, { flag: 'a' });

    const restarted = new JobRegistry(dir);
    await restarted.load();

    expect(restarted.get('job-one')).toMatchObject({ state: 'unknown' });
    await expect(restarted.create(input({ jobId: 'job-two' })))
      .rejects.toMatchObject({ code: 'JobRegistryInvalid' });
  });

  it('rejects an audit with room for prepare but not commit before changing job metadata', async () => {
    const { dir, registry } = await store();
    await registry.create(input());

    const auditPath = join(dir, 'jobs', 'job-one', 'events.jsonl');
    const beforeAudit = await readFile(auditPath, 'utf8');
    const beforeRecord = await readFile(jobRecordPath(dir, 'job-one'), 'utf8');
    const [first] = beforeAudit.trim().split('\n').map((line) => JSON.parse(line));
    const nextPrepareBytes = Buffer.byteLength(`\n${JSON.stringify({
      ...first,
      eventId: 'job-one:2',
      revision: '2',
      state: 'running',
    })}`);
    await writeFile(auditPath, `${beforeAudit}${'\n'.repeat(1_048_576 - Buffer.byteLength(beforeAudit) - nextPrepareBytes)}`);

    await expect(registry.recordLifecycle('job-one', { state: 'running' }))
      .rejects.toMatchObject({ code: 'JobRegistryInvalid' });
    expect(await readFile(jobRecordPath(dir, 'job-one'), 'utf8')).toBe(beforeRecord);

    const restarted = new JobRegistry(dir);
    await restarted.load();
    expect(restarted.get('job-one')).toMatchObject({ state: 'unknown' });
  });

  it('keeps post-rename metadata readable when recovery cannot append its missing commit, then rejects writes', async () => {
    const dir = await home();
    let appends = 0;
    const interrupted = new JobRegistry(dir, {
      appendAudit: async (path, line) => {
        appends++;
        if (appends === 2) throw new Error('interrupted audit');
        await writeFile(path, line, { flag: 'a' });
      },
    });
    await interrupted.load();
    await interrupted.create(input());

    const recovering = new JobRegistry(dir, {
      appendAudit: async () => { throw new Error('audit still unavailable'); },
    });
    await recovering.load();

    expect(recovering.get('job-one')).toMatchObject({ state: 'unknown' });
    await expect(recovering.create(input({ jobId: 'job-two' })))
      .rejects.toMatchObject({ code: 'JobRegistryInvalid' });
  });

  it('retains a genuine orphan prepare without a job record and does not reuse its revision', async () => {
    const dir = await home();
    const orphanPath = join(dir, 'jobs', 'orphan-one', 'events.jsonl');
    await mkdir(join(dir, 'jobs', 'orphan-one'), { recursive: true });
    await writeFile(join(dir, 'jobs', 'revision.json'), JSON.stringify({ version: 1, nextRevision: 2 }));
    await writeFile(orphanPath, `${JSON.stringify({
      version: 1,
      type: 'prepare',
      eventId: 'orphan-one:1',
      revision: '1',
      jobId: 'orphan-one',
      recordHash: 'a'.repeat(64),
      state: 'starting',
      at: '2026-01-01T00:00:00.000Z',
    })}\n`);

    const registry = new JobRegistry(dir);
    await registry.load();

    expect(registry.list().jobs).toEqual([]);
    expect(registry.diagnostics).toContain('Ignored orphan audit preparation for orphan-one; its revision remains consumed.');
    await registry.create(input());
    expect(JSON.parse(await readFile(jobRecordPath(dir, 'job-one'), 'utf8')).job.revision).toBe('2');
  });

  it('does not expose reads or accept writes while load is still in progress', async () => {
    const dir = await home();
    const registry = new JobRegistry(dir);
    const loading = registry.load();

    expect(() => registry.list()).toThrow(JobRegistryError);
    await expect(registry.create(input())).rejects.toMatchObject({ code: 'JobRegistryNotLoaded' });
    await loading;
    await expect(registry.create(input())).resolves.toMatchObject({ jobId: 'job-one' });
  });

  it('retains an orphan prepare and a torn final audit tail without allowing writes', async () => {
    const { dir, registry } = await store();
    await registry.create(input()); const audit = join(dir, 'jobs', 'job-one', 'events.jsonl');
    await writeFile(audit, `${await readFile(audit, 'utf8')}\n{"version":1`, 'utf8');
    const restarted = new JobRegistry(dir); await restarted.load();
    expect(restarted.get('job-one')?.jobId).toBe('job-one');
    await expect(restarted.create(input({ jobId: 'job-two' }))).rejects.toMatchObject({ code: 'JobRegistryInvalid' });
  });

  it('rejects newer schema and unsafe entries without mutating records or exposing unknown secret fields', async () => {
    const { dir, registry } = await store(); await registry.create(input()); const path = jobRecordPath(dir, 'job-one'); const before = JSON.parse(await readFile(path, 'utf8')); before.version = 2; before.job.env = { TOKEN: 'secret' }; await writeFile(path, JSON.stringify(before));
    const tooNew = new JobRegistry(dir); await expect(tooNew.load()).rejects.toMatchObject({ code: 'JobRegistrySchemaTooNew' });
    await expect(tooNew.create(input({ jobId: 'job-two' }))).rejects.toBeInstanceOf(JobRegistryError);
    expect((await readFile(path, 'utf8')).includes('secret')).toBe(true);
    const safeDir = await home(); await mkdir(join(safeDir, 'jobs'), { recursive: true }); await symlink('/tmp', join(safeDir, 'jobs', 'escape')); const safe = new JobRegistry(safeDir); await safe.load(); expect(safe.list().jobs).toEqual([]);
  });

  it('treats a lifecycle/audit mismatch and root symlink as recovery-required without writes', async () => {
    const { dir, registry } = await store(); await registry.create(input()); const path = jobRecordPath(dir, 'job-one'); const changed = JSON.parse(await readFile(path, 'utf8')); changed.job.state = 'running'; await writeFile(path, JSON.stringify(changed));
    const mismatched = new JobRegistry(dir); await mismatched.load(); await expect(mismatched.create(input({ jobId: 'job-two' }))).rejects.toMatchObject({ code: 'JobRegistryInvalid' });
    const linkedHome = await home(); await symlink('/tmp', join(linkedHome, 'jobs')); const linked = new JobRegistry(linkedHome); await expect(linked.load()).rejects.toMatchObject({ code: 'JobRegistryInvalid' }); await expect(linked.create(input())).rejects.toMatchObject({ code: 'JobRegistryNotLoaded' });
  });

  it('rejects a newer schema before requiring old-record fields', async () => {
    const dir = await home(); await mkdir(join(dir, 'jobs', 'job-one'), { recursive: true }); const path = jobRecordPath(dir, 'job-one'); await writeFile(path, JSON.stringify({ version: 2, unrecognized: true }));
    const registry = new JobRegistry(dir); await expect(registry.load()).rejects.toMatchObject({ code: 'JobRegistrySchemaTooNew' }); expect(await readFile(path, 'utf8')).toContain('unrecognized');
  });

  it('blocks mutation when the revision fence is missing beside retained job records', async () => {
    const { dir, registry } = await store(); await registry.create(input()); await unlink(join(dir, 'jobs', 'revision.json'));
    const restarted = new JobRegistry(dir); await restarted.load();
    await expect(restarted.create(input({ jobId: 'job-two' }))).rejects.toMatchObject({ code: 'JobRegistryInvalid' });
  });

  it('does not overwrite a malformed retained job record or follow its audit-file symlink', async () => {
    const { dir, registry } = await store(); await registry.create(input()); const path = jobRecordPath(dir, 'job-one'); await writeFile(path, '{broken');
    const malformed = new JobRegistry(dir); await malformed.load(); await expect(malformed.create(input())).rejects.toMatchObject({ code: 'JobRegistryInvalid' }); expect(await readFile(path, 'utf8')).toBe('{broken');
    const audit = join(dir, 'jobs', 'job-one', 'events.jsonl'); const target = join(dir, 'audit-target'); await writeFile(target, 'keep'); await unlink(audit); await symlink(target, audit);
    const blocked = new JobRegistry(dir); await blocked.load(); await expect(blocked.recordLifecycle('job-one', { state: 'running' })).rejects.toMatchObject({ code: 'JobRegistryInvalid' }); expect(await readFile(target, 'utf8')).toBe('keep');
  });

  it('skips invalid revisions and cross-root stored provenance without exposing control authority', async () => {
    const { dir, registry } = await store(); await registry.create(input({ state: 'exited' })); const path = jobRecordPath(dir, 'job-one'); const bad = JSON.parse(await readFile(path, 'utf8')); bad.job.revision = String(Number.MAX_SAFE_INTEGER + 1); await writeFile(path, JSON.stringify(bad));
    const invalid = new JobRegistry(dir); await invalid.load(); expect(invalid.list().jobs).toEqual([]); await expect(invalid.create(input())).rejects.toMatchObject({ code: 'JobRegistryInvalid' });
    const fresh = await store(); await fresh.registry.create(input({ state: 'exited', provenance: { createdBy: 'agent', sessionId: 'root' } })); const crossPath = jobRecordPath(fresh.dir, 'job-one'); const cross = JSON.parse(await readFile(crossPath, 'utf8')); cross.job.provenance.task = { rootSessionId: 'other', taskKey: 'bad' }; await writeFile(crossPath, JSON.stringify(cross)); const reloaded = new JobRegistry(fresh.dir); await reloaded.load(); expect(reloaded.list().jobs).toEqual([]);
  });
});
