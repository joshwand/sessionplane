import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JobRegistry } from '../src/job-registry.js';
import { ManagedJobError, ManagedJobs, MAX_CONCURRENT_MANAGED_LAUNCHES, MAX_MANAGED_JOBS } from '../src/managed-jobs.js';
import { type JobSupervisorConnection, type SupervisorStatus } from '../src/job-supervisor.js';

const identity = { pid: 1, procStart: 'test-start', verifiedAt: '2026-01-01T00:00:00.000Z' };
vi.mock('../src/job-supervisor.js', async (importOriginal) => ({ ...(await importOriginal<typeof import('../src/job-supervisor.js')>()), processIdentity: async () => identity, verifyProcessIdentity: async () => 'matched' }));

const homes: string[] = [];
afterEach(async () => { await Promise.all(homes.splice(0).map((path) => import('node:fs/promises').then(({ rm }) => rm(path, { recursive: true, force: true })))); });

async function fixture(status?: SupervisorStatus) {
  const home = await mkdtemp(join(tmpdir(), 'vsagent-managed-jobs-')); homes.push(home);
  const executable = join(home, 'command'); await writeFile(executable, '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  const registry = new JobRegistry(home); await registry.load();
  let current = status ?? { state: 'running' as const, supervisor: identity, child: identity }; let stops = 0;
  const connection = {
    descriptorPath: join(home, 'descriptor'), status: vi.fn(async () => current), stop: vi.fn(async () => { stops++; current = { ...current, state: 'stopping' }; return current; }), projection: vi.fn(async () => ({ jobId: 'ignored', start: 'g0:0', end: 'g0:0', startCursor: 'g0:0', endCursor: 'g0:0', unreadBytes: 0, retainedBytes: 0, removedUnreadBytes: 0, removedUnread: [], readerCursor: 'g0:0' })),
  } as unknown as JobSupervisorConnection;
  const launch = vi.fn(async () => connection);
  const manager = new ManagedJobs(home, registry, { supervisorScript: 'test-script', launch, pollMs: 60_000 });
  return { home, executable, registry, manager, launch, connection, stops: () => stops };
}
function spawn(executable: string) { return { kind: 'shell' as const, command: { executable, args: ['hello'] }, cwd: process.cwd(), provenance: { createdBy: 'user' as const } }; }

describe('managed job orchestration', () => {
  it('validates environment and provenance before creating metadata, reserving output, or launching', async () => {
    const { executable, registry, manager, launch } = await fixture();
    await expect(manager.spawn({ ...spawn(executable), env: { NODE_OPTIONS: '--inspect' } })).rejects.toMatchObject({ code: 'Invalid' });
    expect(registry.list().jobs).toEqual([]); expect(manager.supervisorOwnedOutput.size).toBe(0); expect(launch).not.toHaveBeenCalled();
    manager.dispose();
  });

  it('reserves supervisor output, records trusted status/projection, and never persists env values', async () => {
    const { executable, registry, manager } = await fixture();
    const job = await manager.spawn({ ...spawn(executable), env: { SAFE: 'secret-value' } });
    expect(manager.supervisorOwnedOutput).toContain(job.jobId);
    expect(job).toMatchObject({ state: 'running', control: { canStop: true }, output: { endCursor: 'g0:0' } });
    expect(JSON.stringify(registry.get(job.jobId))).not.toContain('secret-value');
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

  it('enforces active and launch transition ceilings', async () => {
    const { executable, manager } = await fixture();
    for (let index = 0; index < MAX_MANAGED_JOBS; index++) await manager.spawn({ ...spawn(executable), label: `job-${index}` });
    await expect(manager.spawn(spawn(executable))).rejects.toMatchObject({ code: 'LimitExceeded' }); manager.dispose();
    expect(MAX_CONCURRENT_MANAGED_LAUNCHES).toBe(4);
  });
});
