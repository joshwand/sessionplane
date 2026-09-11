import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RpcErrorCodes } from '@vsagent/protocol';
import { DaemonServer } from '../src/server.js';
import { IdleGovernor } from '../src/idle.js';
import { JobSupervisorConnection } from '../src/job-supervisor.js';

const homes: string[] = [];
const servers: DaemonServer[] = [];
afterEach(async () => { await Promise.all(servers.splice(0).map((server) => server.close())); for (const home of homes.splice(0)) { const root = join(home, '.vsagent', 'jobs'); for (const entry of (() => { try { return readdirSync(root); } catch { return []; } })()) { const descriptor = join(root, entry, 'supervisor.json'); try { const connection = await JobSupervisorConnection.fromDescriptor(descriptor); await connection.stop({ force: true }); } catch {} try { process.kill(JSON.parse(readFileSync(descriptor, 'utf8')).supervisor.pid, 'SIGKILL'); } catch {} } await new Promise((resolve) => setTimeout(resolve, 80)); rmSync(home, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } });

async function start(home: string, options: ConstructorParameters<typeof DaemonServer>[2] = {}, configure?: (server: DaemonServer) => void) {
  const server = new DaemonServer({ claudeDir: join(home, '.claude'), claudeStateFile: join(home, '.claude.json'), vsagentDir: join(home, '.vsagent') }, undefined, { detachedJobsEnabled: true, supervisorScript: resolve(process.cwd(), 'dist/job-supervisor.js'), ...options });
  configure?.(server);
  servers.push(server); const info = await server.listen(); return { server, info };
}
async function connect(info: { port: number; token: string }) {
  const socket = new WebSocket(`ws://127.0.0.1:${info.port}/rpc?token=${info.token}`);
  await new Promise<void>((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  let id = 0; const pending = new Map<number, (reply: any) => void>();
  const notices: any[] = [];
  socket.on('message', (raw) => { const message = JSON.parse(String(raw)); if (message.method) notices.push(message); else if (message.id !== undefined) pending.get(message.id)?.(message); });
  return { notices, async call(method: string, params: unknown = {}) { const request = ++id; socket.send(JSON.stringify({ jsonrpc: '2.0', id: request, method, params })); return await new Promise<any>((resolve, reject) => { const timer = setTimeout(() => reject(new Error(`timed out: ${method}`)), 4_000); pending.set(request, (reply) => { clearTimeout(timer); pending.delete(request); resolve(reply); }); }); }, close: () => socket.close() };
}
function spawnParams(code: string) { return { kind: 'shell', label: 'tiny child', command: { executable: process.execPath, args: ['-e', code] }, cwd: process.cwd() }; }

describe('managed job lifecycle RPC', () => {
  it('leaves a managed job alive after its initiating runner turn completes', async () => {
    const home = mkdtempSync(join(tmpdir(), 'vsagent-managed-rpc-')); homes.push(home); const sessionId = '11111111-2222-3333-4444-555555555555';
    const project = join(home, '.claude', 'projects', '-managed-rpc'); mkdirSync(project, { recursive: true });
    writeFileSync(join(project, `${sessionId}.jsonl`), JSON.stringify({ type: 'user', uuid: 'u', parentUuid: null, sessionId, cwd: process.cwd(), timestamp: new Date().toISOString(), message: { role: 'user', content: 'hi' } }) + '\n');
    let events: any; let runner: any;
    const { server, info } = await start(home, {}, (value) => { value.runnerFactory = (next: any) => (events = next, runner = { kind: 'fake', status: 'idle', async start() {}, async setPermissionMode() {}, async setModel() {}, async listModels() { return []; }, async getContextUsage() { return { usedTokens: 0 }; }, send() {}, respondPermission() { return false; }, async interrupt() {}, async stop() {}, } as any); });
    const client = await connect(info); await client.call('sessions.resume', { sessionId }); runner.status = 'running'; events.onStatus('running');
    const spawned = await client.call('jobs.spawn', { ...spawnParams("let n=0; setInterval(() => process.stdout.write('turn'+(++n)+'\\n'), 30)"), provenance: { sessionId } });
    runner.status = 'idle'; events.onStatus('idle');
    await vi.waitFor(async () => expect((await client.call('jobs.readOutput', { jobId: spawned.result.job.jobId })).result.chunks.length).toBeGreaterThan(0));
    expect(server.hasLiveWork).toBe(true); expect(server.hasRunningWork).toBe(true);
    const job = await client.call('jobs.get', { jobId: spawned.result.job.jobId }); await client.call('jobs.stop', { jobId: job.result.job.jobId, expectedProcStart: job.result.job.process.procStart, force: true });
    // Terminal persistence and the manager poll both run on bounded timers.
    await vi.waitFor(() => { expect(server.hasLiveWork).toBe(false); expect(server.hasRunningWork).toBe(false); }, { timeout: 4_000 }); client.close();
  });
  it('spawns independently of the initiating RPC, rejects a failed launch truthfully, and serializes stop', async () => {
    const home = mkdtempSync(join(tmpdir(), 'vsagent-managed-rpc-')); homes.push(home);
    const { info } = await start(home); const client = await connect(info);
    const spawned = await client.call('jobs.spawn', spawnParams("process.stdout.write('alive\\n'); setInterval(() => {}, 1000)"));
    expect(spawned.result.job.state).toMatch(/starting|running/);
    await vi.waitFor(async () => expect((await client.call('jobs.readOutput', { jobId: spawned.result.job.jobId })).result.chunks.map((chunk: any) => chunk.text).join('')).toContain('alive'));
    await vi.waitFor(() => expect(client.notices.some((notice) => notice.method === 'job.output' && notice.params.bytes > 0)).toBe(true));
    expect(client.notices.some((notice) => notice.method === 'job.updated' && notice.params.job.control.canStop)).toBe(true);
    // A rejected executable is represented by durable lifecycle metadata, not
    // a successful spawn response with invented running state.
    const badExecutable = join(home, 'bad-interpreter'); writeFileSync(badExecutable, '#!/missing/interpreter\n'); chmodSync(badExecutable, 0o755);
    const failed = await client.call('jobs.spawn', { kind: 'shell', command: { executable: badExecutable }, cwd: process.cwd() });
    await vi.waitFor(async () => expect((await client.call('jobs.get', { jobId: failed.result.job.jobId })).result.job.state).toBe('failed'));
    const stale = await client.call('jobs.stop', { jobId: spawned.result.job.jobId, expectedProcStart: 'stale' });
    expect(stale.error.code).toBe(RpcErrorCodes.JobIdentityMismatch);
    const [one, two] = await Promise.all([client.call('jobs.stop', { jobId: spawned.result.job.jobId }), client.call('jobs.stop', { jobId: spawned.result.job.jobId })]);
    expect(one.result.accepted).toBe(true); expect(two.result.accepted).toBe(true);
    client.close();
  });

  it('blocks ordinary and when-idle retirement while a managed job lives, then recovers output after forced close', async () => {
    const home = mkdtempSync(join(tmpdir(), 'vsagent-managed-rpc-')); homes.push(home);
    let now = 0; let exits = 0;
    const first = await start(home, { scheduleTeardown: (fn) => setTimeout(fn, 0) }); const client = await connect(first.info);
    const governor = new IdleGovernor({ getWorkState: () => ({ hasClients: first.server.clientCount > 0, hasRunningWork: first.server.hasRunningWork, hasNeedsInput: first.server.hasNeedsInput }), onExit: () => { exits++; }, idleExitMs: 0, checkIntervalMs: 1, now: () => now });
    first.server.onRetireWhenIdle = () => governor.retireWhenIdle();
    const spawned = await client.call('jobs.spawn', spawnParams("let n=0; setInterval(() => process.stdout.write('tick'+(++n)+'\\n'), 40)"));
    let before: any;
    await vi.waitFor(async () => { before = await client.call('jobs.readOutput', { jobId: spawned.result.job.jobId }); expect(before.result.chunks.length).toBeGreaterThan(0); });
    expect((await client.call('daemon.shutdown')).error.code).toBe(RpcErrorCodes.DaemonBusy);
    await expect(client.call('daemon.shutdown', { whenIdle: true })).resolves.toMatchObject({ result: { ok: true } });
    await new Promise<void>((resolve) => { (client as any).close(); setTimeout(resolve, 20); }); now = 1; governor.tick(); expect(exits).toBe(0);
    first.server.onShutdownRequested = () => void first.server.close();
    const forceClient = await connect(first.info);
    await expect(forceClient.call('daemon.shutdown', { force: true })).resolves.toMatchObject({ result: { ok: true } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const second = await start(home); const recovered = await connect(second.info);
    await vi.waitFor(async () => expect((await recovered.call('jobs.readOutput', { jobId: spawned.result.job.jobId, after: before.result.end })).result.chunks.length).toBeGreaterThan(0));
    const live = await recovered.call('jobs.get', { jobId: spawned.result.job.jobId });
    const stopped = await recovered.call('jobs.stop', { jobId: live.result.job.jobId, expectedProcStart: live.result.job.process.procStart, force: true });
    expect(stopped.result.accepted).toBe(true); recovered.close();
  });
});
