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
  const registry = new JobRegistry(join(dir, '.sessionplane'));
  const output = new JobOutputStore(join(dir, '.sessionplane'));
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
  const server = new DaemonServer({ claudeDir: join(dir, '.claude'), claudeStateFile: join(dir, '.claude.json'), stateDir: join(dir, '.sessionplane') }, undefined, { ...options, detachedJobsEnabled: enabled });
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

/** A provider-free attached idle session whose feed is the delivery authority. */
function attachDeliveryTarget(server: DaemonServer, root: string, sessionId: string, status: 'idle' | 'running' = 'idle') {
  let listeners: Array<{ onAppend(item: any): void; onReplace(item: any): void }> = [];
  const visible: string[] = []; let sends = 0;
  const feed = {
    async start() { return []; },
    subscribe(events: { onAppend(item: any): void; onReplace(item: any): void }) { listeners.push(events); return () => { listeners = listeners.filter((entry) => entry !== events); }; },
    get listenerCount() { return listeners.length; }, dispose() {},
  };
  const runner = { kind: 'fixture', status, async start() {}, send(text: string) { sends++; visible.push(text); for (const listener of listeners) listener.onAppend({ kind: 'user', id: `accepted-${sends}`, text }); }, async interrupt() {}, async setPermissionMode() {}, respondPermission() { return false; }, async stop() {} };
  const state = server as any;
  state.runners.set(sessionId, runner);
  state.lastPublished.set(sessionId, { id: sessionId, provider: 'claude', transcriptPath: join(root, `${sessionId}.jsonl`) });
  state.feeds.set(sessionId, feed);
  return { feed, visible, sends: () => sends };
}

describe('detached job read-side RPC', () => {
  it('delivers an exact visible sample without a UI lease, acknowledges by default, and keeps explicit ack:false target state private', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sessionplane-jobs-rpc-')); dirs.push(dir); const initial = await seed(dir);
    const { server, info } = await start(dir, true); const canonical = attachDeliveryTarget(server, dir, 'session-a');
    const client = await connect(info.port, info.token);
    const sample = await client.call('jobs.sample', { jobId: 'job-one', instruction: 'Summarize exactly.' });
    expect(sample.result).toMatchObject({ accepted: true, deliveredThrough: initial.end, queued: false, job: { sampling: { sampledCursor: initial.end, lastSampleResult: 'ok' }, output: { unreadBytes: 0 } } });
    expect(canonical.feed.listenerCount).toBe(0); expect(canonical.sends()).toBe(1);
    expect(canonical.visible[0]).toContain('Instruction:\nSummarize exactly.'); expect(canonical.visible[0]).toContain('hello'); expect(canonical.visible[0]).toMatch(/\[sessionplane-delivery:[0-9a-f-]{36}\]$/);

    (server as any).jobSampleAdmissions.clear(); (server as any).globalSampleAdmissions.splice(0); const other = attachDeliveryTarget(server, dir, 'session-b');
    const replay = await client.call('jobs.feedToSession', { jobId: 'job-one', sessionId: 'session-b', ack: false });
    expect(replay.result).toMatchObject({ accepted: true, job: { sampling: { targetSessionId: 'session-b', sampledCursor: initial.start }, output: { unreadBytes: 5 } } });
    expect(other.feed.listenerCount).toBe(0); expect(other.sends()).toBe(1);
    const canonicalState = await client.call('jobs.get', { jobId: 'job-one' });
    expect(canonicalState.result.job).toMatchObject({ sampling: { sampledCursor: initial.end }, output: { unreadBytes: 0 } });
    expect(canonicalState.result.job.sampling.targetSessionId).toBeUndefined();
    await client.close();
  });

  it('refuses unattached or busy targets without resuming them, sending, or advancing their watermark', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sessionplane-jobs-rpc-')); dirs.push(dir); await seed(dir);
    const { server, info } = await start(dir, true); const client = await connect(info.port, info.token);
    const unavailable = await client.call('jobs.sample', { jobId: 'job-one' });
    expect(unavailable.error?.code, JSON.stringify(unavailable)).toBe(-32022);
    const busy = attachDeliveryTarget(server, dir, 'session-a', 'running');
    (server as any).jobSampleAdmissions.clear(); (server as any).globalSampleAdmissions.splice(0);
    expect((await client.call('jobs.sample', { jobId: 'job-one' })).error.code).toBe(-32022);
    expect(busy.sends()).toBe(0); expect((await client.call('jobs.get', { jobId: 'job-one' })).result.job.output.unreadBytes).toBe(5);
    await client.close();
  });

  it('classifies an observed store failure discovered after preparation as output unavailable without recording intent or sending', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sessionplane-jobs-rpc-')); dirs.push(dir); await seed(dir);
    const { server, info } = await start(dir, true); const target = attachDeliveryTarget(server, dir, 'session-a'); const state = server as any;
    state.jobRegistry.jobs.get('job-one').job.ownership = 'observed';
    state.jobRegistry.recovered.delete('job-one');
    const prepare = state.jobDeliveryReceipts.ports.prepare;
    state.jobDeliveryReceipts.ports.prepare = async (...args: any[]) => { const prepared = await prepare(...args); state.jobRegistry.jobs.get('job-one').job.stale = { since: new Date().toISOString(), reason: 'store-error' }; return prepared; };
    const client = await connect(info.port, info.token);
    const stale = await client.call('jobs.sample', { jobId: 'job-one' });
    expect(stale.error?.code, JSON.stringify(stale)).toBe(-32020);
    expect(target.sends()).toBe(0); expect(await (await import('node:fs/promises')).readdir(join(dir, '.sessionplane', 'delivery-receipts')).catch(() => [])).toEqual([]);
    await client.close();
  });

  it('keeps an accepted delivery successful when metadata is pending and reconciles it after restart without resending', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sessionplane-jobs-rpc-')); dirs.push(dir); await seed(dir);
    const first = await start(dir, true); const target = attachDeliveryTarget(first.server, dir, 'session-a'); const state = first.server as any;
    const recordSampling = state.jobRegistry.recordSampling.bind(state.jobRegistry); state.jobRegistry.recordSampling = async () => { throw new Error('metadata disk fault'); };
    const client = await connect(first.info.port, first.info.token);
    expect((await client.call('jobs.sample', { jobId: 'job-one' })).result).toMatchObject({ accepted: true }); expect(target.sends()).toBe(1);
    await client.close(); await first.server.close();
    const second = await start(dir, true); const afterRestart = attachDeliveryTarget(second.server, dir, 'session-a');
    const recovered = await connect(second.info.port, second.info.token);
    await expect(recovered.call('jobs.get', { jobId: 'job-one' })).resolves.toMatchObject({ result: { job: { sampling: { lastSampleResult: 'ok' } } } });
    expect(afterRestart.sends()).toBe(0); state.jobRegistry.recordSampling = recordSampling;
    await recovered.close();
  });

  it('enforces per-job, global, and preparation ceilings while reconciliation does not consume admission', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sessionplane-jobs-rpc-')); dirs.push(dir); await seed(dir); const { server } = await start(dir, true); const state = server as any;
    const release = state.admitJobSample('job-one'); expect(() => state.admitJobSample('job-one')).toThrow(); release();
    for (const id of ['job-a', 'job-b', 'job-c']) { const done = state.admitJobSample(id); done(); }
    expect(() => state.admitJobSample('job-d')).toThrow();
    const before = state.globalSampleAdmissions.length; await state.jobDeliveryReceipts.reconcile('job-one', 'session-a').catch(() => undefined);
    expect(state.globalSampleAdmissions).toHaveLength(before);
  });

  it('does not let a delayed old-target sample revert a newly configured canonical target', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sessionplane-jobs-rpc-')); dirs.push(dir); const initial = await seed(dir); const { server, info } = await start(dir, true); const a = attachDeliveryTarget(server, dir, 'session-a');
    let release!: () => void; const gate = new Promise<void>((resolve) => { release = resolve; }); const state = server as any; const projection = state.jobOutputProjection.bind(server); let first = true;
    state.jobOutputProjection = async (...args: any[]) => { if (first) { first = false; await gate; } return await projection(...args); };
    const client = await connect(info.port, info.token); const pending = client.call('jobs.sample', { jobId: 'job-one' });
    await new Promise((resolve) => setTimeout(resolve, 0)); await state.jobRegistry.recordSampling('job-one', { mode: 'manual', targetSessionId: 'session-b', sampledCursor: initial.start }); release(); await pending;
    expect(a.sends()).toBe(1); expect((await client.call('jobs.get', { jobId: 'job-one' })).result.job.sampling.targetSessionId).toBe('session-b'); await client.close();
  });
  it('keeps an unavailable store absent rather than reporting an empty verified list', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sessionplane-jobs-rpc-')); dirs.push(dir);
    const { info } = await start(dir, false, { taskTreeEnabled: false }); const client = await connect(info.port, info.token);
    expect((await client.call('daemon.status')).result.capabilities).toEqual({ modelShortlist: { rpcVersion: 1 } });
    expect((await client.call('jobs.list')).error.code).toBe(-32601);
    await client.close();
  });

  it('persists only manual/off sampling and rejects periodic scheduling', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sessionplane-jobs-rpc-')); dirs.push(dir); await seed(dir);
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
    const dir = mkdtempSync(join(tmpdir(), 'sessionplane-jobs-rpc-')); dirs.push(dir); const { start: initial, end } = await seed(dir);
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
    const dir = mkdtempSync(join(tmpdir(), 'sessionplane-supervised-rpc-')); dirs.push(dir);
    const home = join(dir, '.sessionplane'); const registry = new JobRegistry(home); await registry.load();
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
    const dir = mkdtempSync(join(tmpdir(), 'sessionplane-supervised-marker-')); dirs.push(dir);
    const home = join(dir, '.sessionplane'); const registry = new JobRegistry(home); await registry.load();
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
    const dir = mkdtempSync(join(tmpdir(), 'sessionplane-jobs-rpc-')); dirs.push(dir);
    const registry = new JobRegistry(join(dir, '.sessionplane')); await registry.load();
    await registry.create({ jobId: 'untargeted', kind: 'watcher', ownership: 'managed', label: 'watch', provenance: { createdBy: 'user' }, state: 'running' });
    const { server, info } = await start(dir, true); const client = await connect(info.port, info.token);
    await server.appendDetachedJobOutput('untargeted', 'stderr', Buffer.from('x'));
    await vi.waitFor(() => expect(client.notices.some((notice) => notice.method === 'job.output' && notice.params.jobId === 'untargeted')).toBe(true));
    const job = (await client.call('jobs.get', { jobId: 'untargeted' })).result.job;
    expect(job.output).toMatchObject({ retainedBytes: 1, unreadBytes: 1 });
    await client.close();
  });

  it('coalesces repeated output appends into one scheduled ten-Hz flush window', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sessionplane-jobs-rpc-')); dirs.push(dir);
    const registry = new JobRegistry(join(dir, '.sessionplane')); await registry.load();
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
