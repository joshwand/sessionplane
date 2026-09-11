import { chmod, mkdtemp, mkdir, rename, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AdoptedJobError, AdoptedJobs, type IdentityResult } from '../src/adopted-jobs.js';
import { JobOutputStore } from '../src/job-output-store.js';
import { JobRegistry } from '../src/job-registry.js';

const homes: string[] = [];
afterEach(async () => { await Promise.all(homes.splice(0).map(async (home) => (await import('node:fs/promises')).rm(home, { recursive: true, force: true }))); });

async function fixture(result: IdentityResult = { kind: 'matched', identity: { pid: 42, procStart: 'start-a', verifiedAt: '2026-01-01T00:00:00.000Z' } }) {
  const home = await mkdtemp(join(tmpdir(), 'vsagent-adopted-jobs-')); homes.push(home);
  const registry = new JobRegistry(home); await registry.load();
  const output = new JobOutputStore(home); await output.load();
  let identity = result;
  const service = new AdoptedJobs(home, registry, output, { identity: vi.fn(async () => identity), pollMs: 60_000 });
  return { home, registry, output, service, setIdentity: (next: IdentityResult) => { identity = next; } };
}
const request = (extra: Record<string, unknown> = {}) => ({ pid: 42, procStart: 'start-a', label: 'User server', provenance: { createdBy: 'user' as const }, ...extra });

describe('observe-only adopted processes', () => {
  it('requires a same-user/start proof, stores observed provenance, and never exposes stop', async () => {
    const { service, registry, setIdentity } = await fixture();
    const job = await service.adopt(request());
    expect(job).toMatchObject({ kind: 'adopted-process', ownership: 'observed', state: 'running', process: { pid: 42, procStart: 'start-a' }, control: { canStop: false } });
    expect(registry.get(job.jobId)?.output).toMatchObject({ startCursor: 'g0:0', endCursor: 'g0:0' });
    await expect(service.stop(job.jobId)).rejects.toMatchObject({ code: 'NotControllable' });
    setIdentity({ kind: 'mismatched' });
    await expect(service.adopt(request({ procStart: 'reused' }))).rejects.toMatchObject({ code: 'IdentityMismatch' });
  });

  it('marks an exited or reused process lost and never sends it a signal', async () => {
    const { service, registry, setIdentity } = await fixture();
    const job = await service.adopt(request());
    setIdentity({ kind: 'absent' }); await service.poll();
    expect(registry.get(job.jobId)).toMatchObject({ state: 'lost', stale: { reason: 'process-unverified' }, control: { canStop: false } });
  });

  it('keeps unavailable identity explicit instead of fabricating an exit', async () => {
    const { service, registry, setIdentity } = await fixture(); const job = await service.adopt(request());
    setIdentity({ kind: 'unavailable' }); await service.poll();
    expect(registry.get(job.jobId)).toMatchObject({ state: 'unknown', stale: { reason: 'process-unverified' } });
  });

  it('captures a bounded final tail before an absent process becomes terminal', async () => {
    const { home, service, output, setIdentity } = await fixture(); const logs = join(home, 'logs'); await mkdir(logs);
    const log = join(logs, 'service.log'); await writeFile(log, 'old\n'); const job = await service.adopt(request({ logPath: log, allowedLogRoots: [logs] }));
    await writeFile(log, 'final\n', { flag: 'a' }); setIdentity({ kind: 'absent' }); await service.poll();
    expect((await output.readOutput({ jobId: job.jobId })).chunks.map((chunk) => chunk.text).join('')).toBe('final\n');
    expect((await output.projection(job.jobId)).terminalAt).toBeDefined();
  });

  it('uses only read-only liveness probes for the default identity inspector', async () => {
    const home = await mkdtemp(join(tmpdir(), 'vsagent-adopted-default-')); homes.push(home);
    const registry = new JobRegistry(home); await registry.load(); const output = new JobOutputStore(home); await output.load();
    const service = new AdoptedJobs(home, registry, output);
    await expect(service.adopt({ pid: process.pid, procStart: 'definitely-not-this-process', provenance: { createdBy: 'user' } })).rejects.toMatchObject({ code: expect.stringMatching(/IdentityMismatch|Unavailable/) });
  });

  it('captures only newly appended bytes from an explicit, allowlisted regular log', async () => {
    const { home, service, output } = await fixture(); const logs = join(home, 'logs'); await mkdir(logs);
    const log = join(logs, 'service.log'); await writeFile(log, 'historical\n');
    const job = await service.adopt(request({ logPath: log, allowedLogRoots: [logs] }));
    expect((await output.readOutput({ jobId: job.jobId })).chunks).toEqual([]);
    await writeFile(log, 'new output\n', { flag: 'a' }); await service.poll();
    expect((await output.readOutput({ jobId: job.jobId })).chunks.map((chunk) => chunk.text).join('')).toBe('new output\n');
  });

  it('rejects logs with no root, outside roots, symlinks, and replacement after adoption', async () => {
    const { home, service } = await fixture(); const logs = join(home, 'logs'); const outside = join(home, 'outside'); await mkdir(logs); await mkdir(outside);
    const log = join(logs, 'service.log'); await writeFile(log, 'x'); const other = join(outside, 'other.log'); await writeFile(other, 'x');
    await expect(service.adopt(request({ logPath: log }))).rejects.toMatchObject({ code: 'OutputUnavailable' });
    await expect(service.adopt(request({ logPath: other, allowedLogRoots: [logs] }))).rejects.toMatchObject({ code: 'OutputUnavailable' });
    const linked = join(logs, 'linked.log'); await symlink(other, linked);
    await expect(service.adopt(request({ logPath: linked, allowedLogRoots: [logs] }))).rejects.toMatchObject({ code: 'OutputUnavailable' });
    await expect(service.adopt(request({ logPath: logs, allowedLogRoots: [logs] }))).rejects.toMatchObject({ code: 'OutputUnavailable' });
    const unreadable = join(logs, 'unreadable.log'); await writeFile(unreadable, 'x'); await chmod(unreadable, 0o000);
    await expect(service.adopt(request({ logPath: unreadable, allowedLogRoots: [logs] }))).rejects.toMatchObject({ code: 'OutputUnavailable' });
    const job = await service.adopt(request({ logPath: log, allowedLogRoots: [logs] }));
    await rename(log, `${log}.old`); await writeFile(log, 'replacement'); await service.poll();
    expect(service.get(job.jobId)).toMatchObject({ stale: { reason: 'store-error' } });
  });

  it('restores a durable EOF offset on restart without replaying prior output', async () => {
    const { home, service, output } = await fixture(); const logs = join(home, 'logs'); await mkdir(logs);
    const log = join(logs, 'service.log'); await writeFile(log, 'old\n'); const job = await service.adopt(request({ logPath: log, allowedLogRoots: [logs] }));
    await writeFile(log, 'one\n', { flag: 'a' }); await service.poll();
    const registry = new JobRegistry(home); await registry.load(); const restartedOutput = new JobOutputStore(home); await restartedOutput.load();
    const restarted = new AdoptedJobs(home, registry, restartedOutput, { identity: async () => ({ kind: 'matched', identity: { pid: 42, procStart: 'start-a', verifiedAt: '2026-01-01T00:00:00.000Z' } }) });
    await writeFile(log, 'two\n', { flag: 'a' }); await restarted.poll();
    expect((await restartedOutput.readOutput({ jobId: job.jobId })).chunks.map((chunk) => chunk.text).join('')).toBe('one\ntwo\n');
    await output.maintain();
  });
});
