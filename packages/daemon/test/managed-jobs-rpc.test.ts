import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RpcErrorCodes } from '@vsagent/protocol';
import { DaemonServer } from '../src/server.js';
import { IdleGovernor } from '../src/idle.js';

const homes: string[] = [];
const servers: DaemonServer[] = [];
afterEach(async () => { await Promise.all(servers.splice(0).map((server) => server.close())); for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true }); });

async function start(home: string, options: ConstructorParameters<typeof DaemonServer>[2] = {}) {
  const server = new DaemonServer({ claudeDir: join(home, '.claude'), claudeStateFile: join(home, '.claude.json'), vsagentDir: join(home, '.vsagent') }, undefined, { detachedJobsEnabled: true, supervisorScript: resolve(process.cwd(), 'dist/job-supervisor.js'), ...options });
  servers.push(server); const info = await server.listen(); return { server, info };
}
async function connect(info: { port: number; token: string }) {
  const socket = new WebSocket(`ws://127.0.0.1:${info.port}/rpc?token=${info.token}`);
  await new Promise<void>((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  let id = 0; const pending = new Map<number, (reply: any) => void>();
  socket.on('message', (raw) => { const message = JSON.parse(String(raw)); if (message.id !== undefined) pending.get(message.id)?.(message); });
  return { async call(method: string, params: unknown = {}) { const request = ++id; socket.send(JSON.stringify({ jsonrpc: '2.0', id: request, method, params })); return await new Promise<any>((resolve, reject) => { const timer = setTimeout(() => reject(new Error(`timed out: ${method}`)), 4_000); pending.set(request, (reply) => { clearTimeout(timer); pending.delete(request); resolve(reply); }); }); }, close: () => socket.close() };
}
function spawnParams(code: string) { return { kind: 'shell', label: 'tiny child', command: { executable: process.execPath, args: ['-e', code] }, cwd: process.cwd() }; }

describe('managed job lifecycle RPC', () => {
  it('spawns independently of the initiating RPC, rejects a failed launch truthfully, and serializes stop', async () => {
    const home = mkdtempSync(join(tmpdir(), 'vsagent-managed-rpc-')); homes.push(home);
    const { info } = await start(home); const client = await connect(info);
    const spawned = await client.call('jobs.spawn', spawnParams("process.stdout.write('alive\\n'); setInterval(() => {}, 1000)"));
    expect(spawned.result.job.state).toMatch(/starting|running/);
    await vi.waitFor(async () => expect((await client.call('jobs.readOutput', { jobId: spawned.result.job.jobId })).result.chunks.map((chunk: any) => chunk.text).join('')).toContain('alive'));
    // A rejected executable is represented by durable lifecycle metadata, not
    // a successful spawn response with invented running state.
    const failed = await client.call('jobs.spawn', spawnParams('process.exit(7)'));
    await vi.waitFor(async () => expect((await client.call('jobs.get', { jobId: failed.result.job.jobId })).result.job.state).toMatch(/exited|failed/));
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
    await vi.waitFor(async () => expect((await client.call('jobs.readOutput', { jobId: spawned.result.job.jobId })).result.chunks.length).toBeGreaterThan(0));
    expect((await client.call('daemon.shutdown')).error.code).toBe(RpcErrorCodes.DaemonBusy);
    await expect(client.call('daemon.shutdown', { whenIdle: true })).resolves.toMatchObject({ result: { ok: true } });
    client.close(); now = 1; governor.tick(); expect(exits).toBe(0);
    await first.server.close();
    const second = await start(home); const recovered = await connect(second.info);
    await vi.waitFor(async () => expect((await recovered.call('jobs.readOutput', { jobId: spawned.result.job.jobId })).result.chunks.length).toBeGreaterThan(0));
    const live = await recovered.call('jobs.get', { jobId: spawned.result.job.jobId });
    const stopped = await recovered.call('jobs.stop', { jobId: live.result.job.jobId, expectedProcStart: live.result.job.process.procStart, force: true });
    expect(stopped.result.accepted).toBe(true); recovered.close();
  });
});
