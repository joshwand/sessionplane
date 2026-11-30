import { mkdtemp, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JobRegistry } from '../src/job-registry.js';
import { ManagedJobError, ManagedJobs, MAX_CONCURRENT_MANAGED_LAUNCHES, MAX_MANAGED_JOBS } from '../src/managed-jobs.js';
import { type JobSupervisorConnection, type SupervisorStatus } from '../src/job-supervisor.js';
import type { JobResourceService } from '../src/job-resource-service.js';
import { JobResourceService as ResourceService } from '../src/job-resource-service.js';
import { JobOutputBudget } from '../src/job-output-budget.js';

const identity = { pid: 1, procStart: 'test-start', verifiedAt: '2026-01-01T00:00:00.000Z' };
vi.mock('../src/job-supervisor.js', async (importOriginal) => ({ ...(await importOriginal<typeof import('../src/job-supervisor.js')>()), processIdentity: async () => identity, verifyProcessIdentity: async () => 'matched' }));

const homes: string[] = [];
afterEach(async () => { await Promise.all(homes.splice(0).map((path) => import('node:fs/promises').then(({ rm }) => rm(path, { recursive: true, force: true })))); });

async function fixture(status?: SupervisorStatus) {
  const home = await mkdtemp(join(tmpdir(), 'sessionplane-managed-jobs-')); homes.push(home);
  const executable = join(home, 'command'); await writeFile(executable, '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  const registry = new JobRegistry(home); await registry.load();
  let current = status ?? { state: 'running' as const, supervisor: identity, child: identity }; let stops = 0;
  const connection = {
    descriptorPath: join(home, 'descriptor'), status: vi.fn(async () => current), stop: vi.fn(async () => { stops++; current = { ...current, state: 'stopping' }; return current; }), projection: vi.fn(async () => ({ jobId: 'ignored', start: 'g0:0', end: 'g0:0', startCursor: 'g0:0', endCursor: 'g0:0', unreadBytes: 0, retainedBytes: 0, removedUnreadBytes: 0, removedUnread: [], readerCursor: 'g0:0' })),
  } as unknown as JobSupervisorConnection;
  const launch = vi.fn(async () => connection); const reconnect = vi.fn(async () => connection);
  let id = 0;
  const resources = { reserveCapture: vi.fn(async (request: { jobId?: string }) => { const jobId = request.jobId ?? `reserved-${++id}`; let state: 'before-effect' | 'after-effect' = 'before-effect'; return { jobId, ownerId: `job:${jobId}`, identity: 'managed:nonce-1234567890123456789012345678901234567890123', grant: { bytes: 8 * 1024 * 1024 }, markEffectBoundary: () => { state = 'after-effect'; }, get effectBoundary() { return state; }, rollbackProvablyNotStarted: async () => {} }; }) } as unknown as JobResourceService;
  const manager = new ManagedJobs(home, registry, { supervisorScript: 'test-script', launch, reconnect, pollMs: 60_000, resources });
  return { home, executable, registry, manager, launch, reconnect, connection, stops: () => stops, setStatus: (next: SupervisorStatus) => { current = next; } };
}
function spawn(executable: string) { return { kind: 'shell' as const, command: { executable, args: ['hello'] }, cwd: process.cwd(), provenance: { createdBy: 'user' as const } }; }

describe('managed job orchestration', () => {
  it('validates environment and provenance before creating metadata, reserving output, or launching', async () => {
    const { executable, registry, manager, launch } = await fixture();
    await expect(manager.spawn({ ...spawn(executable), env: { NODE_OPTIONS: '--inspect' } })).rejects.toMatchObject({ code: 'Invalid' });
    expect(registry.list().jobs).toEqual([]); expect(manager.supervisorOwnedOutput.size).toBe(0); expect(launch).not.toHaveBeenCalled();
    manager.dispose();
  });
  it('validates completion opt-in provenance before creating metadata, reserving output, or launching', async () => {
    const { executable, registry, manager, launch } = await fixture();
    await expect(manager.spawn({ ...spawn(executable), deliverOnExit: true })).rejects.toMatchObject({ code: 'Invalid' });
    expect(registry.list().jobs).toEqual([]); expect(manager.supervisorOwnedOutput.size).toBe(0); expect(launch).not.toHaveBeenCalled();
    await manager.dispose();
  });
  it('persists completion delivery only when requested at managed-job creation', async () => {
    const { executable, manager } = await fixture();
    expect((await manager.spawn({ ...spawn(executable), provenance: { createdBy: 'user', sessionId: 'origin' } })).completion).toBeUndefined();
    expect((await manager.spawn({ ...spawn(executable), jobId: 'opted-in', provenance: { createdBy: 'user', sessionId: 'origin' }, deliverOnExit: true })).completion).toEqual({ state: 'pending' });
    await manager.dispose();
  });
  it('durably reserves before launch, retains an ambiguous launch, and releases a pre-effect create failure', async () => {
    const { home, executable, registry, manager } = await fixture();
    const budget = new JobOutputBudget(home); const resources = new ResourceService(home, { ledger: budget, inventory: async () => ({ complete: true, ledgerPresent: true, owners: [] }), maintain: async () => ({ durableCapBytes: 0, retainedBytes: 0 }) }); await resources.initialize();
    const launch = vi.fn(async (input: any) => { expect(await budget.get(`job:${(await import('node:crypto')).createHash('sha256').update(input.jobId).digest('hex')}`)).toMatchObject({ identity: `managed:${input.supervisorNonce}`, bytes: input.initialOutputCapBytes }); throw new Error('launch lost'); });
    const managed = new ManagedJobs(home, registry, { ...(manager as any).hooks, resources, launch });
    const job = await managed.spawn({ ...spawn(executable), jobId: 'ambiguous' });
    expect(job.state).toBe('unknown'); expect(await budget.get(`job:${(await import('node:crypto')).createHash('sha256').update('ambiguous').digest('hex')}`)).toBeDefined();
    vi.spyOn(registry, 'create').mockRejectedValueOnce(new Error('disk'));
    await expect(managed.spawn({ ...spawn(executable), jobId: 'pre-effect' })).rejects.toThrow('disk');
    expect(launch).toHaveBeenCalledTimes(1); expect(await budget.get(`job:${(await import('node:crypto')).createHash('sha256').update('pre-effect').digest('hex')}`)).toBeUndefined();
    await manager.dispose(); await managed.dispose();
  });

  it('fails closed without resource admission', async () => {
    const { executable, registry, manager } = await fixture();
    const absent = new ManagedJobs((manager as any).stateDir, registry, { ...(manager as any).hooks, resources: undefined });
    await expect(absent.spawn(spawn(executable))).rejects.toMatchObject({ code: 'Unavailable' });
    await manager.dispose(); await absent.dispose();
  });

  it('reserves supervisor output, records trusted status/projection, and never persists env values', async () => {
    const { executable, registry, manager, connection, launch } = await fixture();
    const job = await manager.spawn({ ...spawn(executable), env: { SAFE: 'secret-value' } });
    expect(manager.supervisorOwnedOutput).toContain(job.jobId);
    expect(job).toMatchObject({ state: 'running', control: { canStop: true }, output: { endCursor: 'g0:0' } });
    expect(JSON.stringify(registry.get(job.jobId))).not.toContain('secret-value');
    expect(launch).toHaveBeenCalledWith(expect.objectContaining({ jobId: job.jobId, supervisorNonce: expect.stringMatching(/^nonce-[A-Za-z0-9_-]{40,}$/), initialOutputCapBytes: 8 * 1024 * 1024 }));
    manager.dispose();
  });

  it('counts unknown jobs as live and leaves their stored controls false', async () => {
    const { executable, registry, manager } = await fixture();
    const job = await manager.spawn(spawn(executable));
    await registry.recordLifecycle(job.jobId, { state: 'unknown', stale: { since: new Date().toISOString(), reason: 'daemon-disconnected' } });
    expect(manager.hasLiveWork).toBe(true); expect(manager.hasRunningWork).toBe(true);
    expect(registry.get(job.jobId)!.control.canStop).toBe(false);
    manager.dispose();
  });

  it('serializes repeated stops and rejects a stale expected process identity', async () => {
    const { executable, manager, connection, stops } = await fixture(); const job = await manager.spawn(spawn(executable));
    await expect(manager.stop(job.jobId, { expectedProcStart: 'stale' })).rejects.toMatchObject({ code: 'IdentityMismatch' });
    await Promise.all([manager.stop(job.jobId), manager.stop(job.jobId)]);
    expect(stops()).toBe(1); expect(connection.stop).toHaveBeenCalledWith({ force: false }); manager.dispose();
  });

  it('rejects observed jobs before terminal-stop idempotency', async () => {
    const { registry, manager } = await fixture();
    const observed = await registry.create({ jobId: 'observed-terminal', kind: 'adopted-process', ownership: 'observed', label: 'user process', provenance: { createdBy: 'user' }, state: 'exited' });
    await expect(manager.stop(observed.jobId)).rejects.toMatchObject({ code: 'NotControllable' });
    await manager.dispose();
  });

  it('enforces active and launch transition ceilings', async () => {
    const { executable, manager } = await fixture();
    for (let index = 0; index < MAX_MANAGED_JOBS; index++) await manager.spawn({ ...spawn(executable), label: `job-${index}` });
    await expect(manager.spawn(spawn(executable))).rejects.toMatchObject({ code: 'LimitExceeded' }); manager.dispose();
    expect(MAX_CONCURRENT_MANAGED_LAUNCHES).toBe(4);
  });

  it('atomically reserves the final retained slot across concurrent spawns', async () => {
    const { executable, registry, manager } = await fixture();
    for (let index = 0; index < 31; index++) await registry.create({ jobId: `retained-${index}`, kind: 'shell', ownership: 'observed', label: `retained ${index}`, provenance: { createdBy: 'user' }, state: 'exited' });
    const results = await Promise.allSettled([manager.spawn(spawn(executable)), manager.spawn(spawn(executable))]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(registry.list().jobs).toHaveLength(32); await manager.dispose();
  });

  it('reports a pending spawn as busy and dispose waits for its launch transition', async () => {
    const { executable, registry, manager } = await fixture();
    let release!: () => void; const held = new Promise<void>((resolve) => { release = resolve; });
    const delayed = new ManagedJobs((manager as any).stateDir, registry, { supervisorScript: 'test-script', launch: async () => { await held; return connection; }, pollMs: 60_000, resources: (manager as any).hooks.resources });
    // Validation is asynchronous; wait until the registry has the starting record.
    const creating = delayed.spawn(spawn(executable)); await vi.waitFor(() => expect(registry.list().jobs.length).toBe(1));
    expect(delayed.hasLiveWork).toBe(true); let disposed = false; const closing = delayed.dispose().then(() => { disposed = true; });
    await Promise.resolve(); expect(disposed).toBe(false); release(); await creating; await closing; expect(disposed).toBe(true);
    await manager.dispose();
  });

  it('does not let a delayed poll regress a completed stop', async () => {
    const { executable, manager, registry, connection, setStatus } = await fixture(); const job = await manager.spawn(spawn(executable));
    let release!: (value: SupervisorStatus) => void; const delayed = new Promise<SupervisorStatus>((resolve) => { release = resolve; });
    (connection.status as any).mockImplementationOnce(() => delayed);
    const polling = manager.poll(); await Promise.resolve();
    await manager.stop(job.jobId); release({ state: 'running', supervisor: identity, child: identity }); await polling;
    expect(registry.get(job.jobId)!.state).toBe('stopping'); setStatus({ state: 'stopping', supervisor: identity, child: identity }); await manager.dispose();
  });

  it('does not let a delayed poll transport failure revoke a completed stop', async () => {
    const { executable, manager, registry, connection } = await fixture(); const job = await manager.spawn(spawn(executable));
    let reject!: (error: Error) => void; const delayed = new Promise<SupervisorStatus>((_resolve, fail) => { reject = fail; });
    (connection.status as any).mockImplementationOnce(() => delayed);
    const polling = manager.poll(); await Promise.resolve(); await manager.stop(job.jobId); reject(new Error('temporary transport failure')); await polling;
    expect(registry.get(job.jobId)!.state).toBe('stopping'); expect(manager.get(job.jobId)!.control.canStop).toBe(true); await manager.dispose();
  });

  it('reconnects after a temporary control transport failure and preserves terminal evidence', async () => {
    const { home, executable, manager, registry, connection, reconnect } = await fixture(); const job = await manager.spawn(spawn(executable));
    await writeFile(join(home, 'jobs', job.jobId, 'supervisor-owner.json'), '{"version":1}');
    (connection.status as any).mockRejectedValueOnce(new Error('temporary'));
    await manager.poll(); expect(registry.get(job.jobId)!.state).toBe('unknown');
    await manager.poll(); expect(reconnect).toHaveBeenCalled(); expect(manager.get(job.jobId)!.control.canStop).toBe(true);
    await registry.recordLifecycle(job.jobId, { state: 'exited', exit: { code: 0 } });
    (connection.status as any).mockRejectedValueOnce(new Error('gone')); await manager.poll();
    expect(registry.get(job.jobId)).toMatchObject({ state: 'exited', exit: { code: 0 } }); await manager.dispose();
  });

  it('passes shell-wrapped apostrophes and metacharacters as the original argv', async () => {
    const { executable, manager, launch } = await fixture(); const payload = "O'Hara; $(printf not-expanded)";
    await manager.spawn({ ...spawn('/usr/bin/printf'), command: { executable: '/usr/bin/printf', args: ['%s', payload], shell: true } });
    const launched = launch.mock.calls[0]![0]; const result = spawnSync(launched.executable, launched.args, { encoding: 'utf8' });
    expect(result.status).toBe(0); expect(result.stdout).toBe(payload); await manager.dispose();
  });
});
