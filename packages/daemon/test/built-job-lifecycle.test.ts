import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawn, type ChildProcess } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JobSupervisorConnection, signalVerifiedGroup, verifyProcessIdentity } from '../src/job-supervisor.js';

const roots: string[] = []; const children: { root: string; child: ChildProcess }[] = [];
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// Managed-job lifecycle publication follows a 1s production poll; Vitest also defaults to 1s.
const eventual = { timeout: 10_000, interval: 100 };
async function until(check: () => boolean, message: string) { for (let n = 0; n < 100; n++) { if (check()) return; await pause(50); } throw new Error(message); }
// Surfaces the JSON-RPC error message/code when a response has no result, instead of
// letting the caller hit a bare "Cannot read properties of undefined" on `.result`.
function expectResult<T = any>(response: any, method: string): T {
  if (response?.error) throw new Error(`${method} returned an error: ${response.error.message ?? JSON.stringify(response.error)} (code ${response.error.code})`);
  if (response?.result === undefined) throw new Error(`${method} returned neither a result nor an error: ${JSON.stringify(response)}`);
  return response.result;
}
async function waitForExit(child: ChildProcess, timeoutMs: number, message: string) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { child.removeListener('exit', onExit); reject(new Error(message)); }, timeoutMs);
    const onExit = () => { clearTimeout(timer); resolve(); };
    child.once('exit', onExit);
  });
}
// TASK-110: this test launches the actual built dist/daemon.js as a separate
// process (see `spawn` below), so the in-process vitest mocks/guard in
// test/setup/no-real-provider-cli.ts cannot reach it -- computeDefaultModelListFetchers
// runs for real inside that child on listen(). SESSIONPLANE_CODEX_EXECUTABLE already
// redirects its Codex startup fetch at the fake-codex-app-server.mjs fixture below;
// SESSIONPLANE_CLAUDE_EXECUTABLE does the same for Claude by pointing findClaudeExecutable()
// at /bin/false, a real, already-executable no-op that exits immediately, so the
// Agent SDK spawns that instead of the developer's actual `claude` (no real user
// settings, hooks, or credentials touched). The startup fetch's own try/catch
// (fetchMissingModelListsAtStartup) treats the resulting failure exactly like any
// other unreachable provider: it logs and leaves that provider's cache empty.
// /bin/false is a shell builtin on this platform with no standalone executable at
// that path; /usr/bin/false is the real file.
const FAKE_CLAUDE_EXECUTABLE = '/usr/bin/false';
async function launch(root: string) {
  const bundle = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'daemon.js');
  const fake = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-codex-app-server.mjs');
  const env = { PATH: process.env.PATH!, SESSIONPLANE_HOME: join(root, 'sessionplane'), SESSIONPLANE_CLAUDE_DIR: join(root, 'claude'), SESSIONPLANE_CLAUDE_STATE_FILE: join(root, 'claude.json'), SESSIONPLANE_CODEX_HOME: join(root, 'codex'), CODEX_HOME: join(root, 'codex'), SESSIONPLANE_FAKE_CODEX_ROOT: join(root, 'fake'), SESSIONPLANE_CODEX_EXECUTABLE: fake, SESSIONPLANE_CLAUDE_EXECUTABLE: FAKE_CLAUDE_EXECUTABLE, SESSIONPLANE_DETACHED_JOBS: '1', SESSIONPLANE_DEBUG_RUNNER: '1' };
  const child = spawn(process.execPath, [bundle], { env, stdio: ['ignore', 'ignore', 'pipe'] }); children.push({ root, child });
  let stderr = ''; child.stderr?.on('data', (chunk) => { stderr += String(chunk); });
  let info: any; await until(() => { try { info = JSON.parse(readFileSync(join(root, 'sessionplane', 'daemon.json'), 'utf8')); return info.pid === child.pid; } catch { return false; } }, 'built daemon did not start');
  const socket = new WebSocket(`ws://127.0.0.1:${info.port}/rpc?token=${info.token}`); await new Promise<void>((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  let id = 0; const waiters = new Map<number, (x: any) => void>(); socket.on('message', raw => { const v = JSON.parse(String(raw)); if (v.id !== undefined) { const waiter = waiters.get(v.id); waiters.delete(v.id); waiter?.(v); } });
  return { child, stderr: () => stderr, close: () => { socket.close(); for (const waiter of waiters.values()) waiter({ error: { message: 'fixture socket closed' } }); waiters.clear(); }, call(method: string, params: any = {}) { const request = ++id; socket.send(JSON.stringify({ jsonrpc: '2.0', id: request, method, params })); return new Promise<any>((resolve, reject) => { const timer = setTimeout(() => { waiters.delete(request); reject(new Error(`${method} timeout`)); }, 4000); waiters.set(request, v => { clearTimeout(timer); resolve(v); }); }); } };
}
async function cleanupRoot(root: string) {
  const jobs = join(root, 'sessionplane', 'jobs');
  const errors: unknown[] = [];
  for (const id of existsSync(jobs) ? readdirSync(jobs) : []) {
    const descriptor = join(jobs, id, 'supervisor.json'); if (!existsSync(descriptor)) continue;
    try {
      const raw = JSON.parse(readFileSync(descriptor, 'utf8')).supervisor;
      const before = await verifyProcessIdentity(raw); if (before !== 'matched' && before !== 'absent') throw new Error(`fixture supervisor identity is not verified for ${id}`);
      if (before === 'matched') {
        const connection = await JobSupervisorConnection.fromDescriptor(descriptor); let status = await connection.stop({ force: true });
        for (let n = 0; n < 400 && status.state !== 'exited' && status.state !== 'stopped' && status.state !== 'failed'; n++) { await pause(25); status = await connection.status(); }
        if (status.state !== 'exited' && status.state !== 'stopped' && status.state !== 'failed') throw new Error(`fixture child did not terminate for ${id}`);
        if (!await signalVerifiedGroup(raw, 'SIGTERM')) throw new Error(`fixture supervisor signal was not verified for ${id}`);
        for (let n = 0; n < 40 && await verifyProcessIdentity(raw) === 'matched'; n++) await pause(25);
        if (await verifyProcessIdentity(raw) === 'matched') throw new Error(`fixture supervisor did not exit for ${id}`);
      }
    } catch (error) {
      errors.push(new Error(`fixture supervisor cleanup failed for ${id}`, { cause: error }));
    }
  }
  if (errors.length) throw new AggregateError(errors, `fixture root cleanup failed for ${root}`);
}
async function cleanupFixtures(ownedRoots: string[], ownedChildren: { root: string; child: ChildProcess }[], cleanRoot = cleanupRoot) {
  const errors: unknown[] = []; const cleanedRoots: string[] = []; const shutdownFailures = new Set<string>();
  for (const root of ownedRoots) {
    try { await cleanRoot(root); cleanedRoots.push(root); } catch (error) { errors.push(error); }
  }
  for (const { root, child } of ownedChildren) {
    try {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGTERM'); await waitForExit(child, 1000, 'fixture daemon did not exit');
      }
    } catch (error) { shutdownFailures.add(root); errors.push(error); }
  }
  for (const root of cleanedRoots.filter((root) => !shutdownFailures.has(root))) {
    try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (error) { errors.push(error); }
  }
  if (errors.length) throw new AggregateError(errors, 'fixture cleanup failed');
}
async function restart(root: string, daemon: Awaited<ReturnType<typeof launch>>) {
  daemon.close(); daemon.child.kill('SIGTERM'); await waitForExit(daemon.child, 5000, 'fixture daemon restart did not exit');
  // The fake app-server serializes its disk state with this fixture-owned
  // directory. SIGTERM can land in its tiny critical section, leaving only
  // that stale marker after the owning daemon has exited.
  rmSync(join(root, 'fake', '.threads.lock'), { recursive: true, force: true });
  return launch(root);
}
function fakeUserTexts(root: string, threadId: string): string[] {
  const thread = JSON.parse(readFileSync(join(root, 'fake', 'threads.json'), 'utf8')).threads.find((candidate: any) => candidate.id === threadId);
  return (thread?.turns ?? []).flatMap((turn: any) => turn.items ?? []).filter((item: any) => item.type === 'userMessage')
    .map((item: any) => item.content?.map((part: any) => part.text ?? '').join('') ?? '');
}
function finishFakeTurn(root: string, threadId: string) {
  const thread = JSON.parse(readFileSync(join(root, 'fake', 'threads.json'), 'utf8')).threads.find((candidate: any) => candidate.id === threadId);
  if (!thread?.activeTurnId) throw new Error('fake thread has no active turn');
  mkdirSync(join(root, 'fake', 'complete'), { recursive: true }); writeFileSync(join(root, 'fake', 'complete', threadId), `${thread.activeTurnId}\n`);
}
afterEach(async () => { await cleanupFixtures(roots.splice(0), children.splice(0)); });
describe('built daemon detached-job lifecycle', () => {
  it('attempts fixture daemon shutdown after supervisor cleanup fails', async () => {
    const attempts: string[] = [];
    const child = { exitCode: null, signalCode: null, kill: () => { attempts.push('kill'); (child as any).exitCode = 0; } } as unknown as ChildProcess;
    await expect(cleanupFixtures(['/fixture-root'], [{ root: '/fixture-root', child }], async () => { throw new Error('injected supervisor cleanup failure'); })).rejects.toThrow(AggregateError);
    expect(attempts).toEqual(['kill']);
  });
  it('preserves fixture metadata when its daemon cannot be confirmed stopped', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sessionplane-cleanup-metadata-'));
    writeFileSync(join(root, 'metadata.json'), '{}');
    const child = {
      exitCode: null, signalCode: null, kill() {},
      once() { return child; }, removeListener() { return child; },
    } as unknown as ChildProcess;
    try {
      await expect(cleanupFixtures([root], [{ root, child }], async () => {})).rejects.toThrow(AggregateError);
      expect(existsSync(join(root, 'metadata.json'))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('keeps completion off by default and delivers one failed result after busy-to-idle recovery', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sessionplane-built-completion-')); roots.push(root); const first = await launch(root);
    const ordinary = await first.call('jobs.spawn', { kind: 'shell', cwd: root, command: { executable: process.execPath, args: ['-e', 'process.exit(0)'] } });
    await vi.waitFor(async () => expect((await first.call('jobs.get', { jobId: ordinary.result.job.jobId })).result.job.state).toMatch(/exited|failed/), eventual);
    expect((await first.call('jobs.get', { jobId: ordinary.result.job.jobId })).result.job.completion).toBeUndefined();
    await expect(first.call('jobs.spawn', { kind: 'shell', cwd: root, deliverOnExit: true, command: { executable: process.execPath, args: ['-e', 'process.exit(0)'] } })).resolves.toMatchObject({ error: expect.anything() });

    const created = await first.call('sessions.create', { cwd: root, provider: 'codex', permissionMode: 'plan' }); const sessionId = expectResult(created, 'sessions.create').session.sessionId;
    await first.call('sessions.send', { sessionId, text: 'remain busy until the job exits' });
    let thread: any; await vi.waitFor(() => { thread = JSON.parse(readFileSync(join(root, 'fake', 'threads.json'), 'utf8')).threads.find((candidate: any) => candidate.id === sessionId); expect(thread?.activeTurnId).toBeTruthy(); }, eventual);
    const spawned = await first.call('jobs.spawn', { kind: 'shell', cwd: root, deliverOnExit: true, provenance: { sessionId, turnId: thread.activeTurnId }, command: { executable: process.execPath, args: ['-e', "process.stdout.write('completion-marker\\n');process.exit(7)"] } }); const job = spawned.result.job;
    await vi.waitFor(async () => expect((await first.call('jobs.get', { jobId: job.jobId })).result.job).toMatchObject({ state: expect.stringMatching(/exited|failed/), exit: { code: 7 }, completion: { state: 'pending' } }), eventual);
    expect(fakeUserTexts(root, sessionId).filter((text) => text.startsWith('SessionPlane job completion result')).length).toBe(0);

    const second = await restart(root, first);
    await vi.waitFor(async () => expect((await second.call('sessions.resume', { sessionId })).result).toBeDefined(), eventual);
    await vi.waitFor(() => { const current = JSON.parse(readFileSync(join(root, 'fake', 'threads.json'), 'utf8')).threads.find((candidate: any) => candidate.id === sessionId); expect(current?.activeTurnId).toBeTruthy(); }, eventual);
    // Recovery must retain the provider's active turn. If it briefly reports
    // idle, completion delivery can race a rejected turn/start before this
    // fixture deliberately makes the originating turn idle.
    await pause(200);
    await expect(second.call('sessions.subscribe', { sessionId })).resolves.toMatchObject({ result: { session: { status: 'running' } } });
    expect(fakeUserTexts(root, sessionId).filter((text) => text.startsWith('SessionPlane job completion result')).length).toBe(0);
    await expect(second.call('jobs.get', { jobId: job.jobId })).resolves.toMatchObject({ result: { job: { completion: { state: 'pending' } } } });
    finishFakeTurn(root, sessionId);
    try {
      await vi.waitFor(() => expect(fakeUserTexts(root, sessionId).filter((text) => text.startsWith('SessionPlane job completion result')).length).toBe(1), eventual);
    } catch (error) {
      const completion = await second.call('jobs.get', { jobId: job.jobId });
      const session = await second.call('sessions.subscribe', { sessionId });
      const fake = JSON.parse(readFileSync(join(root, 'fake', 'threads.json'), 'utf8')).threads.find((candidate: any) => candidate.id === sessionId);
      throw new Error(`completion dispatch diagnostics ${JSON.stringify({ completion: completion.result?.job?.completion, session: session.result?.session, activeTurnId: fake?.activeTurnId, turns: fake?.turns?.map((turn: any) => ({ id: turn.id, status: turn.status, text: turn.items?.map((item: any) => item.content?.map((part: any) => part.text).join('')).join('\n') })), stderr: second.stderr() })}`, { cause: error });
    }
    const failedText = fakeUserTexts(root, sessionId).find((text) => text.startsWith('SessionPlane job completion result'))!;
    expect(failedText).toContain(`job=${job.label} id=${job.jobId}`); expect(failedText).toContain('exitCode=7'); expect(failedText).toContain('completion-marker');
    await vi.waitFor(() => { const current = JSON.parse(readFileSync(join(root, 'fake', 'threads.json'), 'utf8')).threads.find((candidate: any) => candidate.id === sessionId); expect(current?.activeTurnId).toBeTruthy(); }, eventual); finishFakeTurn(root, sessionId);
    await vi.waitFor(async () => expect((await second.call('jobs.get', { jobId: job.jobId })).result.job.completion).toMatchObject({ state: 'delivered' }), eventual);
    const third = await restart(root, second);
    await vi.waitFor(async () => expect((await third.call('sessions.resume', { sessionId })).result).toBeDefined(), eventual);
    await pause(250);
    expect(fakeUserTexts(root, sessionId).filter((text) => text.startsWith('SessionPlane job completion result')).length).toBe(1);
    third.close();
  }, 35_000);
  it('delivers empty, already-sampled, and stopped opted-in child outcomes through public RPCs', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sessionplane-built-terminal-results-')); roots.push(root); const daemon = await launch(root);
    const created = await daemon.call('sessions.create', { cwd: root, provider: 'codex', permissionMode: 'plan' }); const sessionId = expectResult(created, 'sessions.create').session.sessionId;
    const completionTexts = () => fakeUserTexts(root, sessionId).filter((text) => text.startsWith('SessionPlane job completion result'));
    const finishCompletion = async (count: number) => {
      await vi.waitFor(() => expect(completionTexts()).toHaveLength(count), eventual);
      await vi.waitFor(() => { const thread = JSON.parse(readFileSync(join(root, 'fake', 'threads.json'), 'utf8')).threads.find((candidate: any) => candidate.id === sessionId); expect(thread?.activeTurnId).toBeTruthy(); }, eventual);
      finishFakeTurn(root, sessionId); await vi.waitFor(async () => expect((await daemon.call('sessions.subscribe', { sessionId })).result.session.status).toBe('idle'), eventual);
    };
    const empty = await daemon.call('jobs.spawn', { kind: 'shell', cwd: root, deliverOnExit: true, provenance: { sessionId }, command: { executable: process.execPath, args: ['-e', 'process.exit(0)'] } });
    await vi.waitFor(async () => expect((await daemon.call('jobs.get', { jobId: empty.result.job.jobId })).result.job).toMatchObject({ state: expect.stringMatching(/exited|failed/), completion: { state: expect.stringMatching(/pending|delivered/) } }), eventual);
    await finishCompletion(1);
    expect(completionTexts()[0]).toContain('exitCode=0'); expect(completionTexts()[0]).toContain('outputAfter=');

    const release = join(root, 'release-sampled');
    // The exit begins only after the release condition and crosses Vitest's default deadline.
    const sampled = await daemon.call('jobs.spawn', { kind: 'shell', cwd: root, deliverOnExit: true, provenance: { sessionId }, command: { executable: process.execPath, args: ['-e', `const fs=require('fs');process.stdout.write('already-sampled\\n');const timer=setInterval(()=>{if(fs.existsSync(${JSON.stringify(release)})){clearInterval(timer);setTimeout(()=>process.exit(0),1250)}},20)`] } });
    await vi.waitFor(async () => expect((await daemon.call('jobs.readOutput', { jobId: sampled.result.job.jobId })).result.chunks.length).toBeGreaterThan(0), eventual);
    const manual = await daemon.call('jobs.sample', { jobId: sampled.result.job.jobId, instruction: 'Report the current output.' }); expect(manual.result).toMatchObject({ accepted: true });
    await vi.waitFor(() => { const thread = JSON.parse(readFileSync(join(root, 'fake', 'threads.json'), 'utf8')).threads.find((candidate: any) => candidate.id === sessionId); expect(thread?.activeTurnId).toBeTruthy(); }, eventual); finishFakeTurn(root, sessionId);
    await vi.waitFor(async () => expect((await daemon.call('sessions.subscribe', { sessionId })).result.session.status).toBe('idle'), eventual);
    writeFileSync(release, 'exit'); await vi.waitFor(async () => expect((await daemon.call('jobs.get', { jobId: sampled.result.job.jobId })).result.job.state).toMatch(/exited|failed/), eventual);
    await finishCompletion(2); expect(completionTexts()[1]).toContain(`outputAfter=${manual.result.deliveredThrough}`); expect(completionTexts()[1]).toContain('already-sampled');

    const stopped = await daemon.call('jobs.spawn', { kind: 'shell', cwd: root, deliverOnExit: true, provenance: { sessionId }, command: { executable: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'] } });
    await daemon.call('jobs.stop', { jobId: stopped.result.job.jobId, expectedProcStart: stopped.result.job.process.procStart, force: true });
    await vi.waitFor(async () => expect((await daemon.call('jobs.get', { jobId: stopped.result.job.jobId })).result.job).toMatchObject({ state: expect.stringMatching(/stopped|exited|failed/), completion: { state: expect.stringMatching(/pending|delivered/) } }), eventual);
    await finishCompletion(3); expect(completionTexts()[2]).toContain('signal=');

    const missingInterpreter = join(root, 'missing-interpreter'); writeFileSync(missingInterpreter, '#!/missing/interpreter\n'); chmodSync(missingInterpreter, 0o755);
    const launchFailure = await daemon.call('jobs.spawn', { kind: 'shell', cwd: root, deliverOnExit: true, provenance: { sessionId }, command: { executable: missingInterpreter } });
    await vi.waitFor(async () => expect((await daemon.call('jobs.get', { jobId: launchFailure.result.job.jobId })).result.job).toMatchObject({ state: 'failed', exit: { reason: expect.any(String) }, completion: { state: expect.stringMatching(/pending|delivered/) } }), eventual);
    await finishCompletion(4); expect(completionTexts()[3]).toContain('state=failed'); expect(completionTexts()[3]).toContain('reason=');
    daemon.close();
  }, 35_000);
  it('keeps a supervisor-owned ticking job alive across a built daemon restart', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sessionplane-built-job-')); roots.push(root); const first = await launch(root);
    const created = await first.call('sessions.create', { cwd: root, provider: 'codex', permissionMode: 'plan' }); const sessionId = expectResult(created, 'sessions.create').session.sessionId;
    await first.call('sessions.send', { sessionId, text: 'controlled initiating turn' });
    let thread: any; await vi.waitFor(() => { thread = JSON.parse(readFileSync(join(root, 'fake', 'threads.json'), 'utf8')).threads.find((candidate: any) => candidate.activeTurnId); expect(thread).toBeDefined(); }, eventual);
    const spawned = await first.call('jobs.spawn', { kind: 'shell', cwd: root, provenance: { sessionId, turnId: thread.activeTurnId }, command: { executable: process.execPath, args: ['-e', "let n=0;setInterval(()=>process.stdout.write('tick'+(++n)+'\\n'),30)"] } }); const job = spawned.result.job;
    let output: any; await vi.waitFor(async () => { output = await first.call('jobs.readOutput', { jobId: job.jobId }); expect(output.result.chunks.length).toBeGreaterThan(0); }, eventual); const identity = job.process.procStart;
    mkdirSync(join(root, 'fake', 'complete'), { recursive: true }); writeFileSync(join(root, 'fake', 'complete', thread.id), `${thread.activeTurnId}\n`);
    await vi.waitFor(async () => expect((await first.call('sessions.subscribe', { sessionId })).result.session.status).toBe('idle'), eventual);
    const second = await restart(root, first);
    await vi.waitFor(async () => { const continued = await second.call('jobs.readOutput', { jobId: job.jobId, after: output.result.end }); expect(continued.result?.chunks?.length, JSON.stringify(continued)).toBeGreaterThan(0); }, eventual);
    const live = await second.call('jobs.get', { jobId: job.jobId }); expect(live.result.job.process.procStart).toBe(identity);
    const unattached = await second.call('jobs.sample', { jobId: job.jobId }); expect(unattached.error.code).toBe(-32022);
    await vi.waitFor(async () => { const listed = await second.call('sessions.list'); expect(listed.result?.some((session: any) => session.sessionId === sessionId), JSON.stringify({ listed, stderr: second.stderr() })).toBe(true); }, eventual);
    await vi.waitFor(async () => { const resumed = await second.call('sessions.resume', { sessionId }); expect(resumed.result, JSON.stringify(resumed)).toBeDefined(); }, eventual);
    await vi.waitFor(async () => { const subscribed = await second.call('sessions.subscribe', { sessionId }); expect(subscribed.result?.session?.status, JSON.stringify(subscribed)).toBe('idle'); }, eventual);
    await pause(1100); // The refused unattached probe is deliberately charged.
    const sample = await second.call('jobs.sample', { jobId: job.jobId, instruction: 'Report tick output exactly.' }); expect(sample.result, JSON.stringify(sample)).toMatchObject({ accepted: true }); expect(sample.result.job.sampling.sampledCursor).toBe(sample.result.deliveredThrough);
    thread = JSON.parse(readFileSync(join(root, 'fake', 'threads.json'), 'utf8')).threads.find((candidate: any) => candidate.activeTurnId); writeFileSync(join(root, 'fake', 'complete', thread.id), `${thread.activeTurnId}\n`);
    await vi.waitFor(async () => expect((await second.call('sessions.subscribe', { sessionId })).result.session.status).toBe('idle'), eventual);
    await pause(1100);
    const feed = await second.call('jobs.feedToSession', { jobId: job.jobId, sessionId, ack: false });
    expect(feed.result, JSON.stringify(feed)).toMatchObject({ accepted: true, job: { output: { unreadBytes: expect.any(Number) } } });
    // ack:false visibly delivers through the fake provider but leaves its
    // watermark for an explicit, public acknowledgement.
    expect(feed.result.job.sampling.sampledCursor).toBe(sample.result.deliveredThrough);
    thread = JSON.parse(readFileSync(join(root, 'fake', 'threads.json'), 'utf8')).threads.find((candidate: any) => candidate.activeTurnId);
    writeFileSync(join(root, 'fake', 'complete', thread.id), `${thread.activeTurnId}\n`);
    await vi.waitFor(async () => expect((await second.call('sessions.subscribe', { sessionId })).result.session.status).toBe('idle'), eventual);
    const acknowledged = await second.call('jobs.ackOutput', { jobId: job.jobId, reader: { kind: 'agent', sessionId }, through: feed.result.deliveredThrough, expectedPrevious: sample.result.deliveredThrough });
    expect(acknowledged.result, JSON.stringify(acknowledged)).toMatchObject({ job: { sampling: { sampledCursor: feed.result.deliveredThrough } } });

    // A second built-daemon restart sees both the surviving process identity
    // and the durable delivery watermark exclusively through public RPCs.
    const third = await restart(root, second);
    await vi.waitFor(async () => {
      const recovered = await third.call('jobs.get', { jobId: job.jobId });
      expect(recovered.result.job).toMatchObject({ process: { procStart: identity }, sampling: { sampledCursor: feed.result.deliveredThrough } });
      const continued = await third.call('jobs.readOutput', { jobId: job.jobId, after: feed.result.deliveredThrough });
      expect(continued.result?.chunks?.length, JSON.stringify(continued)).toBeGreaterThan(0);
    }, eventual);
    await third.call('jobs.stop', { jobId: job.jobId, expectedProcStart: identity, force: true });
    await vi.waitFor(async () => expect((await third.call('jobs.get', { jobId: job.jobId })).result.job.state).toMatch(/stopped|exited/), eventual);
    const terminal = await restart(root, third);
    const persisted = await terminal.call('jobs.get', { jobId: job.jobId });
    expect(persisted.result.job).toMatchObject({ state: expect.stringMatching(/stopped|exited/), process: { procStart: identity }, sampling: { sampledCursor: feed.result.deliveredThrough } });
    expect((await terminal.call('jobs.readOutput', { jobId: job.jobId })).result.chunks.length).toBeGreaterThan(0);
    terminal.close();
  }, 35_000);
});
