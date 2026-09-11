import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { JobOutputStore } from '../src/job-output-store.js';
import { JobRegistry } from '../src/job-registry.js';
import { DaemonServer } from '../src/server.js';
import { launchSupervisor } from '../src/job-supervisor.js';

const dirs: string[] = [];
const servers: DaemonServer[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function seed(dir: string) {
  const registry = new JobRegistry(join(dir, '.vsagent'));
  const output = new JobOutputStore(join(dir, '.vsagent'));
  await registry.load(); await output.load();
  const end = await output.append('job-one', 'stdout', Buffer.from('hello'));
  const range = await output.readOutput({ jobId: 'job-one' });
  await registry.create({
    jobId: 'job-one', kind: 'shell', ownership: 'managed', label: 'safe label',
    command: { executable: 'safe-command', args: [], display: 'safe-command' }, cwd: '/safe',
    provenance: { createdBy: 'agent', sessionId: 'session-a' }, state: 'running',
  });
  return { start: range.start, end };
}

async function start(dir: string, enabled: boolean, options: ConstructorParameters<typeof DaemonServer>[2] = {}) {
  const server = new DaemonServer({ claudeDir: join(dir, '.claude'), claudeStateFile: join(dir, '.claude.json'), vsagentDir: join(dir, '.vsagent') }, undefined, { ...options, detachedJobsEnabled: enabled });
  servers.push(server);
  return { server, info: await server.listen() };
}

async function connect(port: number, token: string) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc?token=${token}`);
  await new Promise<void>((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  const notices: { method: string; params: any }[] = [];
  const replies = new Map<number, (reply: any) => void>(); let id = 0;
  socket.on('message', (data) => { const message = JSON.parse(String(data)); if (message.method) notices.push(message); else if (message.id !== undefined) replies.get(message.id)?.(message); });
  return {
    notices,
    async call(method: string, params: unknown = {}) { const requestId = ++id; socket.send(JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params })); return await new Promise<any>((resolve, reject) => { const timeout = setTimeout(() => reject(new Error(`timed out: ${method}`)), 2_000); replies.set(requestId, (reply) => { clearTimeout(timeout); replies.delete(requestId); resolve(reply); }); }); },
    async close() { if (socket.readyState === WebSocket.CLOSED) return; await new Promise<void>((resolve) => { socket.once('close', resolve); socket.close(); }); },
  };
}

describe('detached job read-side RPC', () => {
  it('keeps an unavailable store absent rather than reporting an empty verified list', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vsagent-jobs-rpc-')); dirs.push(dir);
    const { info } = await start(dir, false); const client = await connect(info.port, info.token);
    expect((await client.call('daemon.status')).result.capabilities).toBeUndefined();
    expect((await client.call('jobs.list')).error.code).toBe(-32601);
    await client.close();
  });

  it('persists only manual/off sampling and rejects periodic scheduling', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vsagent-jobs-rpc-')); dirs.push(dir); await seed(dir);
    const { info } = await start(dir, true); const client = await connect(info.port, info.token);
    const manual = await client.call('jobs.setSampling', { jobId: 'job-one', mode: 'manual', targetSessionId: 'session-b' });
    expect(manual.result.job.sampling).toMatchObject({ mode: 'manual', targetSessionId: 'session-b' });
    expect(manual.result.job.sampling).not.toHaveProperty('intervalMs');
    // Admission happens before a feed lease/payload allocation and charges an
    // unavailable attempt, so repeated probes cannot become a busy queue.
    expect((await client.call('jobs.sample', { jobId: 'job-one' })).error.message).toBe('Sampling target is unavailable.');
    expect((await client.call('jobs.feedToSession', { jobId: 'job-one', sessionId: 'session-c' })).error.code).toBe(-32021);
    expect((await client.call('jobs.setSampling', { jobId: 'job-one', mode: 'periodic', intervalMs: 1 })).error.code).toBe(-32602);
    const off = await client.call('jobs.setSampling', { jobId: 'job-one', mode: 'off' });
    expect(off.result.job.sampling).toMatchObject({ mode: 'off', targetSessionId: 'session-b' });
    await client.close();
  });

  it('reads bounded durable output, acknowledges with a revisioned event, and recovers after restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vsagent-jobs-rpc-')); dirs.push(dir); const { start: initial, end } = await seed(dir);
    const first = await start(dir, true); const client = await connect(first.info.port, first.info.token);
    expect((await client.call('daemon.status')).result.capabilities.detachedJobs).toEqual({ rpcVersion: 1, storeVersion: 1 });
    const listed = await client.call('jobs.list', { sessionId: 'session-a' });
    expect(listed.result.jobs).toHaveLength(1); expect(listed.result.jobs[0]).not.toHaveProperty('env');
    const output = await client.call('jobs.readOutput', { jobId: 'job-one', after: initial, maxBytes: 5 });
    expect(output.result).toMatchObject({ jobId: 'job-one', end, chunks: [{ text: 'hello' }] });
    const ack = await client.call('jobs.ackOutput', { jobId: 'job-one', reader: { kind: 'agent', sessionId: 'session-a' }, through: end, expectedPrevious: initial });
    expect(ack.result.job.output).toMatchObject({ endCursor: end, unreadBytes: 0 });
    await vi.waitFor(() => expect(client.notices.filter((notice) => notice.method === 'job.updated')).toHaveLength(1));
    const event = client.notices.find((notice) => notice.method === 'job.updated')!;
    expect(Number(event.params.revision)).toBeGreaterThan(Number(listed.result.snapshotRevision));
    const otherReader = await client.call('jobs.ackOutput', { jobId: 'job-one', reader: { kind: 'agent', sessionId: 'session-b' }, through: end, expectedPrevious: initial });
    expect(otherReader.result.job.output.unreadBytes).toBe(0);
    expect((await client.call('jobs.get', { jobId: 'job-one' })).result.job.output.unreadBytes).toBe(0);
    await Promise.all([
      first.server.appendDetachedJobOutput('job-one', 'stdout', Buffer.from('!')),
      first.server.appendDetachedJobOutput('job-one', 'stdout', Buffer.from('?')),
    ]);
    await vi.waitFor(() => expect(client.notices.filter((notice) => notice.method === 'job.output').reduce((bytes, notice) => bytes + notice.params.bytes, 0)).toBe(2));
    const outputEvents = client.notices.filter((notice) => notice.method === 'job.output');
    expect(outputEvents.every((notice) => notice.params.jobId === 'job-one')).toBe(true);
    expect(JSON.stringify(outputEvents)).not.toContain('hello');
    const afterFlushList = await client.call('jobs.list', { sessionId: 'session-a' });
    const afterFlushGet = await client.call('jobs.get', { jobId: 'job-one' });
    expect(afterFlushGet.result.job.output).toEqual(afterFlushList.result.jobs[0].output);
    expect((await client.call('jobs.ackOutput', { jobId: 'job-one', reader: { kind: 'agent', sessionId: 'session-a' }, through: end, expectedPrevious: initial })).error.code).toBe(-32019);
    expect((await client.call('jobs.readOutput', { jobId: 'missing' })).error.code).toBe(-32014);
    await client.close(); await first.server.close();
    const second = await start(dir, true); const recovered = await connect(second.info.port, second.info.token);
    const afterRestart = await recovered.call('jobs.list', { sessionId: 'session-a' });
    expect(afterRestart.result.jobs[0]).toMatchObject({ state: 'unknown', output: { unreadBytes: 2 } });
    expect(Number(afterRestart.result.snapshotRevision)).toBeGreaterThan(Number(listed.result.snapshotRevision));
    const recoveredAck = await recovered.call('jobs.ackOutput', { jobId: 'job-one', reader: { kind: 'agent', sessionId: 'session-a' }, through: afterRestart.result.jobs[0].output.endCursor, expectedPrevious: end });
    expect(recoveredAck.result.job.state).toBe('unknown');
    await recovered.close();
  });

  it('routes managed output through its surviving supervisor across daemon restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vsagent-supervised-rpc-')); dirs.push(dir);
    const home = join(dir, '.vsagent'); const registry = new JobRegistry(home); await registry.load();
    await registry.create({ jobId: 'managed-proxy', kind: 'shell', ownership: 'managed', label: 'managed', provenance: { createdBy: 'daemon-recovery', sessionId: 'session-a' }, state: 'running' });
    const supervisor = await launchSupervisor({ jobId: 'managed-proxy', jobDirectory: join(home, 'jobs', 'managed-proxy'), executable: process.execPath, args: ['-e', "process.stdout.write('one\\n'); setTimeout(() => process.stdout.write('two\\n'), 60); setTimeout(() => process.exit(0), 120)"], cwd: dir, supervisorScript: resolve(process.cwd(), 'dist/job-supervisor.js') });
    try {
      const first = await start(dir, true); const client = await connect(first.info.port, first.info.token);
      await vi.waitFor(async () => expect((await client.call('jobs.readOutput', { jobId: 'managed-proxy' })).result.chunks.map((chunk: any) => chunk.text).join('')).toContain('one'));
      const initial = (await client.call('jobs.readOutput', { jobId: 'managed-proxy' })).result.start;
      await first.server.close(); await client.close();
      const second = await start(dir, true); const recovered = await connect(second.info.port, second.info.token);
      await vi.waitFor(async () => expect((await recovered.call('jobs.readOutput', { jobId: 'managed-proxy', after: initial })).result.chunks.map((chunk: any) => chunk.text).join('')).toContain('two'));
      const read = await recovered.call('jobs.readOutput', { jobId: 'managed-proxy' });
      await expect(recovered.call('jobs.ackOutput', { jobId: 'managed-proxy', reader: { kind: 'agent', sessionId: 'session-a' }, through: read.result.end, expectedPrevious: initial })).resolves.toMatchObject({ result: { job: { jobId: 'managed-proxy' } } });
      expect((await recovered.call('jobs.ackOutput', { jobId: 'managed-proxy', reader: { kind: 'agent', sessionId: 'session-a' }, through: read.result.end, expectedPrevious: initial })).error.code).toBe(-32019);
      expect((await recovered.call('jobs.get', { jobId: 'managed-proxy' })).result.job.output.unreadBytes).toBe(0);
      expect((await recovered.call('jobs.list', { sessionId: 'session-a', includeTerminal: true })).result.jobs[0].output.unreadBytes).toBe(0);
      await recovered.close();
    } finally {
      try { process.kill(JSON.parse(await (await import('node:fs/promises')).readFile(supervisor.descriptorPath, 'utf8')).supervisor.pid, 'SIGKILL'); } catch {}
    }
  });

  it('fails closed when a durable supervisor marker survives a missing descriptor', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vsagent-supervised-marker-')); dirs.push(dir);
    const home = join(dir, '.vsagent'); const registry = new JobRegistry(home); await registry.load();
    await registry.create({ jobId: 'marked-proxy', kind: 'shell', ownership: 'managed', label: 'marked', provenance: { createdBy: 'daemon-recovery' }, state: 'running' });
    const supervisor = await launchSupervisor({ jobId: 'marked-proxy', jobDirectory: join(home, 'jobs', 'marked-proxy'), executable: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], cwd: dir, supervisorScript: resolve(process.cwd(), 'dist/job-supervisor.js') });
    try {
      const descriptor = JSON.parse(await (await import('node:fs/promises')).readFile(supervisor.descriptorPath, 'utf8'));
      await (await import('node:fs/promises')).rm(supervisor.descriptorPath);
      const { server, info } = await start(dir, true); const client = await connect(info.port, info.token);
      expect((await client.call('jobs.readOutput', { jobId: 'marked-proxy' })).error.code).toBe(-32020);
      await expect(server.appendDetachedJobOutput('marked-proxy', 'stdout', Buffer.from('must-not-write'))).rejects.toMatchObject({ code: -32020 });
      await client.close();
      process.kill(descriptor.supervisor.pid, 'SIGKILL');
    } catch (error) { throw error; }
  });

  it('projects and invalidates output for a valid job without an agent target', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vsagent-jobs-rpc-')); dirs.push(dir);
    const registry = new JobRegistry(join(dir, '.vsagent')); await registry.load();
    await registry.create({ jobId: 'untargeted', kind: 'watcher', ownership: 'managed', label: 'watch', provenance: { createdBy: 'user' }, state: 'running' });
    const { server, info } = await start(dir, true); const client = await connect(info.port, info.token);
    await server.appendDetachedJobOutput('untargeted', 'stderr', Buffer.from('x'));
    await vi.waitFor(() => expect(client.notices.some((notice) => notice.method === 'job.output' && notice.params.jobId === 'untargeted')).toBe(true));
    const job = (await client.call('jobs.get', { jobId: 'untargeted' })).result.job;
    expect(job.output).toMatchObject({ retainedBytes: 1, unreadBytes: 1 });
    await client.close();
  });

  it('coalesces repeated output appends into one scheduled ten-Hz flush window', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vsagent-jobs-rpc-')); dirs.push(dir);
    const registry = new JobRegistry(join(dir, '.vsagent')); await registry.load();
    await registry.create({ jobId: 'paced', kind: 'watcher', ownership: 'managed', label: 'paced', provenance: { createdBy: 'user' }, state: 'running' });
    let flush: (() => void) | undefined; let schedules = 0;
    const { server, info } = await start(dir, true, { scheduleJobEventFlush(fn) { schedules++; flush = fn; return undefined; } });
    const client = await connect(info.port, info.token);
    await Promise.all([server.appendDetachedJobOutput('paced', 'stdout', Buffer.from('a')), server.appendDetachedJobOutput('paced', 'stdout', Buffer.from('b'))]);
    expect(schedules).toBe(1);
    flush!();
    await vi.waitFor(() => expect(client.notices.filter((notice) => notice.method === 'job.output').reduce((bytes, notice) => bytes + notice.params.bytes, 0)).toBe(2));
    await server.appendDetachedJobOutput('paced', 'stdout', Buffer.from('c'));
    expect(schedules).toBe(2);
    await client.close();
  });
});
