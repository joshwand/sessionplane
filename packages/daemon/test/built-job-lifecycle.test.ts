import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawn, type ChildProcess } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';

const roots: string[] = []; const children: ChildProcess[] = [];
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check: () => boolean, message: string) { for (let n = 0; n < 100; n++) { if (check()) return; await pause(50); } throw new Error(message); }
async function launch(root: string) {
  const bundle = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'daemon.js');
  const fake = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-codex-app-server.mjs');
  const env = { PATH: process.env.PATH!, VSAGENT_HOME: join(root, 'vsagent'), VSAGENT_CLAUDE_DIR: join(root, 'claude'), VSAGENT_CLAUDE_STATE_FILE: join(root, 'claude.json'), VSAGENT_CODEX_HOME: join(root, 'codex'), CODEX_HOME: join(root, 'codex'), VSAGENT_FAKE_CODEX_ROOT: join(root, 'fake'), VSAGENT_CODEX_EXECUTABLE: fake, VSAGENT_DETACHED_JOBS: '1' };
  const child = spawn(process.execPath, [bundle], { env, stdio: ['ignore', 'ignore', 'ignore'] }); children.push(child);
  let info: any; await until(() => { try { info = JSON.parse(readFileSync(join(root, 'vsagent', 'daemon.json'), 'utf8')); return true; } catch { return false; } }, 'built daemon did not start');
  const socket = new WebSocket(`ws://127.0.0.1:${info.port}/rpc?token=${info.token}`); await new Promise<void>((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  let id = 0; const waiters = new Map<number, (x: any) => void>(); socket.on('message', raw => { const v = JSON.parse(String(raw)); if (v.id !== undefined) waiters.get(v.id)?.(v); });
  return { child, close: () => socket.close(), call(method: string, params: any = {}) { const request = ++id; socket.send(JSON.stringify({ jsonrpc: '2.0', id: request, method, params })); return new Promise<any>((resolve, reject) => { const timer = setTimeout(() => reject(new Error(`${method} timeout`)), 4000); waiters.set(request, v => { clearTimeout(timer); resolve(v); }); }); } };
}
afterEach(async () => { for (const child of children.splice(0)) { child.kill('SIGTERM'); await pause(50); if (child.exitCode === null) child.kill('SIGKILL'); } for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
describe('built daemon detached-job lifecycle', () => {
  it('keeps a supervisor-owned ticking job alive across a built daemon restart', async () => {
    const root = mkdtempSync(join(tmpdir(), 'vsagent-built-job-')); roots.push(root); const first = await launch(root);
    const created = await first.call('sessions.create', { cwd: root, provider: 'codex', permissionMode: 'plan' }); const sessionId = created.result.session.sessionId;
    await first.call('sessions.send', { sessionId, text: 'controlled initiating turn' });
    let thread: any; await vi.waitFor(() => { thread = JSON.parse(readFileSync(join(root, 'fake', 'threads.json'), 'utf8')).threads.find((candidate: any) => candidate.activeTurnId); expect(thread).toBeDefined(); });
    const spawned = await first.call('jobs.spawn', { kind: 'shell', cwd: root, provenance: { sessionId, turnId: thread.activeTurnId }, command: { executable: process.execPath, args: ['-e', "let n=0;setInterval(()=>process.stdout.write('tick'+(++n)+'\\n'),30)"] } }); const job = spawned.result.job;
    let output: any; await vi.waitFor(async () => { output = await first.call('jobs.readOutput', { jobId: job.jobId }); expect(output.result.chunks.length).toBeGreaterThan(0); }); const identity = job.process.procStart;
    mkdirSync(join(root, 'fake', 'complete'), { recursive: true }); writeFileSync(join(root, 'fake', 'complete', thread.id), `${thread.activeTurnId}\n`);
    await vi.waitFor(async () => expect((await first.call('sessions.subscribe', { sessionId })).result.session.status).toBe('idle'));
    first.close(); first.child.kill('SIGTERM'); await new Promise<void>((resolve) => first.child.once('exit', () => resolve())); const second = await launch(root);
    await vi.waitFor(async () => expect((await second.call('jobs.readOutput', { jobId: job.jobId, after: output.result.end })).result.chunks.length).toBeGreaterThan(0));
    const live = await second.call('jobs.get', { jobId: job.jobId }); expect(live.result.job.process.procStart).toBe(identity);
    await second.call('jobs.stop', { jobId: job.jobId, expectedProcStart: identity, force: true }); await vi.waitFor(async () => expect((await second.call('jobs.get', { jobId: job.jobId })).result.job.state).toMatch(/stopped|exited/)); second.close();
  }, 20_000);
});
