import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DaemonServer } from '../src/server.js';
import { JobOutputStore } from '../src/job-output-store.js';
import { JobRegistry } from '../src/job-registry.js';
import { JobResourceRuntime } from '../src/job-resource-runtime.js';

const homes: string[] = []; const servers: DaemonServer[] = [];
const initial = new Date('2026-01-01T00:00:00.000Z');

afterEach(async () => {
  vi.useRealTimers(); await Promise.all(servers.splice(0).map((server) => server.close()));
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

async function connect(info: { port: number; token: string }) {
  const socket = new WebSocket(`ws://127.0.0.1:${info.port}/rpc?token=${info.token}`);
  await new Promise<void>((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  const notices: any[] = []; const pending = new Map<number, (reply: any) => void>(); let id = 0;
  socket.on('message', (raw) => { const message = JSON.parse(String(raw)); if (message.method) notices.push(message); else if (message.id !== undefined) pending.get(message.id)?.(message); });
  return { notices, close: () => socket.close(), call(method: string, params: unknown = {}) { const request = ++id; socket.send(JSON.stringify({ jsonrpc: '2.0', id: request, method, params })); return new Promise<any>((resolve, reject) => { const timer = setTimeout(() => reject(new Error(`timed out: ${method}`)), 2_000); pending.set(request, (reply) => { clearTimeout(timer); pending.delete(request); resolve(reply); }); }); } };
}

async function seed(home: string, jobId: string) {
  const registry = new JobRegistry(join(home, '.sessionplane')); await registry.load();
  const job = await registry.create({ jobId, kind: 'adopted-process', ownership: 'observed', label: jobId, provenance: { createdBy: 'user' }, process: { pid: 42, procStart: 'fixture-start', verifiedAt: initial.toISOString() }, state: 'lost' });
  const output = new JobOutputStore(join(home, '.sessionplane')); await output.load(); await output.setTerminal(jobId, initial.toISOString());
  const resources = new JobResourceRuntime(join(home, '.sessionplane'), registry, output, { observedDrain: async () => ({ drained: true, terminalAt: initial.toISOString() }) });
  await resources.initialize();
  return { registry, resources, job };
}

async function start(home: string) {
  const server = new DaemonServer({ claudeDir: join(home, '.claude'), claudeStateFile: join(home, '.claude.json'), stateDir: join(home, '.sessionplane') }, undefined, {
    detachedJobsEnabled: true, supervisorScript: 'fixture-supervisor', adoptedJobPollMs: 50,
    adoptedJobIdentity: async () => ({ kind: 'matched' as const, identity: { pid: 42, procStart: 'fixture-start', verifiedAt: initial.toISOString() } }),
  });
  servers.push(server); return { server, info: await server.listen() };
}

describe('terminal retirement runtime acceptance', () => {
  it('expires an observed record through the server, releases its grant, broadcasts removal, and never signals the adopted pid', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(initial);
    const home = mkdtempSync(join(tmpdir(), 'sessionplane-retirement-runtime-')); homes.push(home); const seeded = await seed(home, 'expired-observed');
    const before = await seeded.resources.ledger.snapshot(); expect(before.grants).toHaveLength(1);
    const kill = vi.spyOn(process, 'kill'); const { server, info } = await start(home); const client = await connect(info);
    expect((await client.call('jobs.list', { includeTerminal: true })).result.jobs).toEqual([expect.objectContaining({ jobId: seeded.job.jobId, ownership: 'observed' })]);
    vi.setSystemTime(new Date('2026-01-09T00:00:00.000Z'));
    await (server as any).runRetirementMaintenance();
    await vi.waitFor(async () => expect((await client.call('jobs.list', { includeTerminal: true })).result.jobs).toEqual([]));
    expect(client.notices).toContainEqual(expect.objectContaining({ method: 'job.removed', params: expect.objectContaining({ jobId: seeded.job.jobId }) }));
    expect((await (server as any).jobResources.ledger.snapshot()).grants).toEqual([]);
    expect(kill).not.toHaveBeenCalled(); kill.mockRestore(); client.close();
  });

  it('replays a seeded quarantined coordinator journal at server startup and permits a fresh owner admission', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(initial);
    const home = mkdtempSync(join(tmpdir(), 'sessionplane-retirement-runtime-')); homes.push(home); const seeded = await seed(home, 'quarantined-observed');
    const resource = await seeded.resources.retirementResource(seeded.job.jobId); expect(resource).toBeDefined();
    vi.setSystemTime(new Date('2026-01-09T00:00:00.000Z'));
    const intent = await seeded.registry.beginRetirement(seeded.job.jobId);
    await seeded.resources.retireOwner(seeded.job.jobId, resource!);
    await seeded.registry.completeRetirement(intent, { kind: 'owner-retired', verifiedAt: new Date().toISOString() });
    const coordinator = join(home, '.sessionplane', 'job-retirement-service'); mkdirSync(coordinator, { recursive: true });
    writeFileSync(join(coordinator, `${seeded.job.jobId}.json`), JSON.stringify({ version: 1, jobId: seeded.job.jobId, intent, resource, phase: 'quarantined' }));
    const { server, info } = await start(home); const client = await connect(info);
    expect((await client.call('jobs.list', { includeTerminal: true })).result.jobs).toEqual([]);
    expect((await (server as any).jobResources.ledger.snapshot()).grants).toEqual([]);
    const replacement = await client.call('jobs.adopt', { pid: 42, procStart: 'fixture-start', label: 'fresh observed owner' });
    expect(replacement.result.job).toMatchObject({ ownership: 'observed', control: { canStop: false } });
    client.close();
  });
});
