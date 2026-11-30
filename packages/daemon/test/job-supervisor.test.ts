import { connect, createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { access, chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { JobSupervisorConnection, coalesceOutput, launchSupervisor, processIdentity, signalVerifiedGroup } from '../src/job-supervisor.js';

const fixtures: Array<{ home: string; connection: JobSupervisorConnection }> = [];
afterEach(async () => { await Promise.all(fixtures.splice(0).map(async ({ home, connection }) => { try { const status = await connection.status(); if (status.state === 'running' || status.state === 'stopping') await connection.stop(); } catch {} try { const raw = JSON.parse(await readFile(join(home, 'jobs', 'managed-job', 'supervisor.json'), 'utf8')); process.kill(raw.supervisor.pid, 'SIGKILL'); } catch {} await rm(home, { recursive: true, force: true }); })); });

async function launch(args: string[], graceMs = 100, limits: Pick<import('../src/job-supervisor.js').SupervisorLaunch, 'maxOutputIndexEntries' | 'outputFlushMs'> = {}, supervisorScript = resolve(process.cwd(), 'dist/job-supervisor.js')) {
  const home = await mkdtemp(join(tmpdir(), 'sessionplane-supervisor-'));
  const connection = await launchSupervisor({
    jobId: 'managed-job', jobDirectory: join(home, 'jobs', 'managed-job'), executable: process.execPath, args,
    cwd: home, graceMs, supervisorScript,
    environment: { SUPERVISOR_VISIBLE: 'yes' }, ...limits,
  });
  fixtures.push({ home, connection }); return { home, connection };
}
async function pausedTerminalSupervisor(home: string) {
  const entry = join(home, 'paused-terminal-supervisor.mjs');
  const supervisor = pathToFileURL(resolve(process.cwd(), 'out/job-supervisor.js')).href;
  const output = pathToFileURL(resolve(process.cwd(), 'out/job-output-store.js')).href;
  await writeFile(entry, `
import { access, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { JobOutputStore } from ${JSON.stringify(output)};
import { runJobSupervisor } from ${JSON.stringify(supervisor)};
const config = await new Promise((resolve, reject) => {
  process.once('message', resolve);
  process.once('disconnect', () => reject(new Error('missing launch configuration')));
});
const ready = join(config.cwd, 'terminal-persistence-ready');
const release = join(config.cwd, 'terminal-persistence-release');
const original = JobOutputStore.prototype.setTerminal;
JobOutputStore.prototype.setTerminal = async function (...args) {
  await writeFile(ready, 'ready');
  for (;;) { try { await access(release); break; } catch { await delay(5); } }
  return original.apply(this, args);
};
await runJobSupervisor(config);
`);
  return entry;
}
async function eventually<T>(read: () => Promise<T>, test: (value: T) => boolean, attempts = 100): Promise<T> {
  for (let attempt = 0; attempt < attempts; attempt++) { const value = await read(); if (test(value)) return value; await new Promise((done) => setTimeout(done, 20)); }
  throw new Error('timed out waiting for supervisor');
}
async function eventuallyRejects(read: () => Promise<unknown>, attempts = 100): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try { await read(); } catch { return; }
    await new Promise((done) => setTimeout(done, 20));
  }
  throw new Error('supervisor endpoint remained reachable');
}

describe('managed job supervisor (real subprocess)', () => {
  it('preserves stream arrival order while batching adjacent chunks', () => {
    expect(coalesceOutput([
      { stream: 'stdout', data: Buffer.from('A') }, { stream: 'stderr', data: Buffer.from('B') }, { stream: 'stdout', data: Buffer.from('C') }, { stream: 'stdout', data: Buffer.from('D') },
    ]).map((chunk) => `${chunk.stream}:${chunk.data.toString()}`)).toEqual(['stdout:A', 'stderr:B', 'stdout:CD']);
  });

  it('continues durable output after the process that launched it exits', async () => {
    const home = await mkdtemp(join(tmpdir(), 'sessionplane-supervisor-parent-'));
    const modulePath = resolve(process.cwd(), 'out/job-supervisor.js');
    const supervisorScript = resolve(process.cwd(), 'dist/job-supervisor.js');
    const childCode = "setTimeout(() => console.log('after-parent'), 100)";
    const launcherCode = `import(process.env.MODULE).then(async ({ launchSupervisor }) => { await launchSupervisor({ jobId: 'managed-job', jobDirectory: process.env.JOB_DIRECTORY, executable: process.execPath, args: ['-e', ${JSON.stringify(childCode)}], cwd: process.env.OUTPUT_HOME, supervisorScript: process.env.SUPERVISOR_SCRIPT }); })`;
    const launcher = spawn(process.execPath, ['-e', launcherCode], { env: { ...process.env, MODULE: modulePath, OUTPUT_HOME: home, JOB_DIRECTORY: join(home, 'jobs', 'managed-job'), SUPERVISOR_SCRIPT: supervisorScript }, stdio: 'ignore' });
    await new Promise<void>((done, fail) => { launcher.once('exit', (code) => code === 0 ? done() : fail(new Error(`launcher exited ${code}`))); launcher.once('error', fail); });
    const connection = await eventually(() => JobSupervisorConnection.fromDescriptor(join(home, 'jobs', 'managed-job', 'supervisor.json')), async () => true);
    fixtures.push({ home, connection });
    await eventually(() => connection.status(), (status) => status.state === 'exited');
    expect(await readFile(join(home, 'jobs', 'managed-job', 'output.log'), 'utf8')).toContain('after-parent');
  });

  it('keeps writing stdout and stderr after the initiating connection is discarded, then authenticates a reconnect', async () => {
    const { home, connection } = await launch(['-e', "console.log('out'); console.error('err'); setTimeout(() => process.exit(0), 50)"]);
    const terminal = await eventually(() => connection.status(), (status) => status.state === 'exited');
    expect(terminal.child).toBeDefined();
    const reconnected = await JobSupervisorConnection.fromDescriptor(connection.descriptorPath);
    expect((await reconnected.status()).state).toBe('exited');
    // The supervisor remains the sole output-store writer; inspect its terminal
    // log directly rather than constructing a competing JobOutputStore writer.
    const log = await readFile(join(home, 'jobs', 'managed-job', 'output.log'), 'utf8');
    expect(log).toContain('out');
    expect(log).toContain('err');
  });

  it('proxies bounded reads, independent durable reader acknowledgements, and reconnect cursors', async () => {
    const { connection } = await launch(['-e', "process.stdout.write('first\\n'); setTimeout(() => process.stdout.write('second\\n'), 40); setTimeout(() => process.exit(0), 100)"]);
    const first = await eventually(() => connection.readOutput({ jobId: 'managed-job' }), (read) => read.chunks.some((chunk: any) => chunk.text.includes('first')));
    const initial = first.start;
    await eventually(() => connection.readOutput({ jobId: 'managed-job', after: initial }), (read) => read.chunks.some((chunk: any) => chunk.text.includes('second')));
    const all = await connection.readOutput({ jobId: 'managed-job' });
    const end = all.end;
    const noTarget = await connection.projection('managed-job');
    expect(noTarget.readerCursor).toBe(noTarget.startCursor);
    await connection.ackAgent({ jobId: 'managed-job', sessionId: 'session-a', through: end, expectedPrevious: initial });
    await expect(connection.ackAgent({ jobId: 'managed-job', sessionId: 'session-a', through: end, expectedPrevious: initial })).rejects.toMatchObject({ code: 'CursorConflict' });
    expect((await connection.projection('managed-job', 'session-b')).unreadBytes).toBeGreaterThan(0);
    const reconnected = await JobSupervisorConnection.fromDescriptor(connection.descriptorPath);
    expect((await reconnected.readOutput({ jobId: 'managed-job', after: initial })).end).toBe(end);
  });

  it('returns a bounded escaped read through the authenticated wire envelope', async () => {
    const { connection } = await launch(['-e', "process.stdout.write(Buffer.alloc(65536)); setTimeout(() => process.exit(0), 30)"]);
    const read = await eventually(() => connection.readOutput({ jobId: 'managed-job', maxBytes: 64 * 1024 }), (value) => value.chunks.length > 0);
    expect(Buffer.byteLength(JSON.stringify(read))).toBeLessThan(512 * 1024);
    expect(read.chunks[0].binary).toBe(true);
    expect(read.hasMore).toBe(true);
  });

  it('authenticates bounded tail reads and preserves the final output text', async () => {
    const { connection } = await launch(['-e', "process.stdout.write('first\\n' + 'middle\\n'.repeat(400) + 'FINAL'); setTimeout(() => process.exit(0), 40)"]);
    const tail = await eventually(() => connection.readOutputTail({ jobId: 'managed-job', maxBytes: 512, maxLines: 4 }), (value) => value.chunks.some((chunk) => chunk.text.includes('FINAL')));
    expect(tail.chunks.map((chunk) => chunk.text).join('')).toContain('FINAL');
    expect(tail.chunks.reduce((total, chunk) => total + Buffer.byteLength(chunk.text), 0)).toBeLessThanOrEqual(512);
    await expect(connection.readOutputTail({ jobId: 'other-job', maxBytes: 64, maxLines: 1 })).rejects.toMatchObject({ code: 'Invalid' });
    await expect(connection.readOutputTail({ jobId: 'managed-job', maxBytes: 65 * 1024, maxLines: 1 })).rejects.toMatchObject({ code: 'LimitExceeded' });
  });

  it('rejects malformed status, stop, and output authenticated success payloads', async () => {
    const home = await mkdtemp(join(tmpdir(), 'sessionplane-supervisor-schema-'));
    const identity = await processIdentity(process.pid);
    if (!identity) throw new Error('test process identity unavailable');
    const jobDirectory = join(home, 'jobs', 'managed-job'); const nonce = 'b'.repeat(43);
    await mkdir(jobDirectory, { recursive: true });
    let response: unknown = { jobId: 'wrong-job', chunks: [], start: 'x', end: 'x', hasMore: false, truncated: false, removedUnread: [] };
    const server = createServer((socket) => socket.once('data', () => socket.end(`${JSON.stringify({ ok: true, result: response })}\n`)));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address(); if (!address || typeof address === 'string') throw new Error('no address');
    const descriptorPath = join(jobDirectory, 'supervisor.json');
    await writeFile(join(jobDirectory, 'supervisor-owner.json'), JSON.stringify({ version: 2, jobId: 'managed-job', nonce }), { mode: 0o600 });
    await writeFile(descriptorPath, JSON.stringify({ version: 1, jobId: 'managed-job', nonce, host: '127.0.0.1', port: address.port, token: 'a'.repeat(43), supervisor: identity }), { mode: 0o600 }); await chmod(descriptorPath, 0o600);
    const connection = await JobSupervisorConnection.fromDescriptor(descriptorPath);
    response = { state: 'running' };
    await expect(connection.status()).rejects.toMatchObject({ code: 'Unavailable' });
    response = { jobId: 'managed-job', state: 'running', supervisor: { ...identity, procStart: 'replacement-supervisor' }, child: identity };
    await expect(connection.status()).rejects.toMatchObject({ code: 'Unavailable' });
    response = { jobId: 'managed-job', state: 'running', supervisor: identity, child: { pid: 'not-a-pid', procStart: 'x', verifiedAt: 'now' } };
    await expect(connection.stop()).rejects.toMatchObject({ code: 'Unavailable' });
    await expect(connection.readOutput({ jobId: 'managed-job' })).rejects.toMatchObject({ code: 'Unavailable' });
    response = { jobId: 'managed-job', startCursor: 'x', endCursor: 'x' };
    await expect(connection.projection('managed-job')).rejects.toMatchObject({ code: 'Unavailable' });
    server.close(); await rm(home, { recursive: true, force: true });
  });

  it('rolls a tiny-chunk index and continues capturing later output', async () => {
    const script = "let count = 0; const write = () => { process.stdout.write('x'); if (++count < 12) setTimeout(write, 2); else process.stdout.write('tail'); }; write();";
    const { home, connection } = await launch(['-e', script], 100, { maxOutputIndexEntries: 4, outputFlushMs: 0 });
    expect((await eventually(() => connection.status(), (status) => status.state === 'exited')).state).toBe('exited');
    const log = await readFile(join(home, 'jobs', 'managed-job', 'output.log'), 'utf8');
    expect(log).toContain('tail');
    expect(log.length).toBeGreaterThan(4);
  });

  it('reports unknown while final output persistence is pending, then publishes terminal output', async () => {
    const home = await mkdtemp(join(tmpdir(), 'sessionplane-supervisor-paused-terminal-'));
    const entry = await pausedTerminalSupervisor(home);
    const connection = await launchSupervisor({ jobId: 'managed-job', jobDirectory: join(home, 'jobs', 'managed-job'), executable: process.execPath, args: ['-e', "process.stdout.write('tail')"], cwd: home, supervisorScript: entry });
    fixtures.push({ home, connection });
    await eventually(async () => { try { await access(join(home, 'terminal-persistence-ready')); return true; } catch { return false; } }, Boolean);
    const status = await Promise.race([connection.status(), new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error('status waited for terminal persistence')), 200))]);
    expect(status).toMatchObject({ state: 'unknown', exit: { reason: 'final output is still being persisted' } });
    await writeFile(join(home, 'terminal-persistence-release'), 'release');
    expect((await eventually(() => connection.status(), (value) => value.state === 'exited')).state).toBe('exited');
    expect(await readFile(join(home, 'jobs', 'managed-job', 'output.log'), 'utf8')).toContain('tail');
  });

  it('rejects an unauthenticated local connection and a descriptor whose supervisor identity changed', async () => {
    const { home, connection } = await launch(['-e', 'setInterval(() => {}, 1000)']);
    const descriptor = JSON.parse(await readFile(connection.descriptorPath, 'utf8'));
    const rejection = await new Promise<string>((done, fail) => {
      const socket = connect({ host: descriptor.host, port: descriptor.port }); let result = '';
      socket.on('connect', () => socket.write(`${JSON.stringify({ token: 'x'.repeat(43), method: 'maintainOwner' })}\n`));
      socket.on('data', (chunk) => { result += chunk; }); socket.on('end', () => done(result)); socket.on('error', fail);
    });
    expect(JSON.parse(rejection)).toMatchObject({ ok: false, code: 'Unauthenticated' });
    descriptor.supervisor.procStart = 'pid-reused';
    await expect(JobSupervisorConnection.fromDescriptor(connection.descriptorPath.replace(/supervisor\.json$/, 'missing.json'))).rejects.toMatchObject({ code: 'Unavailable' });
    // A PID alone cannot be reused as authority: the real process identity has
    // a different start value and the descriptor verifier refuses it.
    await expect(processIdentity(descriptor.supervisor.pid)).resolves.not.toMatchObject({ procStart: descriptor.supervisor.procStart });
    await expect((async () => { const path = connection.descriptorPath; await (await import('node:fs/promises')).writeFile(path, JSON.stringify(descriptor), { mode: 0o600 }); return JobSupervisorConnection.fromDescriptor(path); })()).rejects.toMatchObject({ code: 'IdentityMismatch' });
    // Restore the descriptor so afterEach can terminate this isolated fixture.
    descriptor.supervisor.procStart = (await processIdentity(descriptor.supervisor.pid))!.procStart;
    await (await import('node:fs/promises')).writeFile(join(home, 'jobs', 'managed-job', 'supervisor.json'), JSON.stringify(descriptor), { mode: 0o600 });
    let signals = 0;
    await expect(signalVerifiedGroup({ pid: process.pid, procStart: 'reused-pid', verifiedAt: new Date().toISOString() }, 'SIGTERM', () => { signals++; })).resolves.toBe(false);
    expect(signals).toBe(0);
  });

  it('refuses a sibling supervisor descriptor copied into another job directory without touching either child', async () => {
    const home = await mkdtemp(join(tmpdir(), 'sessionplane-supervisor-binding-'));
    const launchBound = (jobId: string) => launchSupervisor({ jobId, jobDirectory: join(home, 'jobs', jobId), executable: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], cwd: home, supervisorScript: resolve(process.cwd(), 'dist/job-supervisor.js') });
    const left = await launchBound('left-job'); const right = await launchBound('right-job');
    const leftDescriptor = await readFile(left.descriptorPath, 'utf8');
    const rightDescriptor = await readFile(right.descriptorPath, 'utf8');
    try {
      await writeFile(right.descriptorPath, leftDescriptor, { mode: 0o600 });
      await expect(JobSupervisorConnection.fromDescriptor(right.descriptorPath)).rejects.toMatchObject({ code: 'Unavailable' });
      expect((await left.status()).state).toBe('running');
      expect((await right.status()).state).toBe('running');
    } finally {
      for (const raw of [leftDescriptor, rightDescriptor]) try { process.kill(JSON.parse(raw).supervisor.pid, 'SIGKILL'); } catch {}
      await rm(home, { recursive: true, force: true });
    }
  });

  it('publishes a reconnectable terminal failure when the child cannot launch', async () => {
    const home = await mkdtemp(join(tmpdir(), 'sessionplane-supervisor-failure-'));
    const failed = await launchSupervisor({ jobId: 'managed-job', jobDirectory: join(home, 'jobs', 'managed-job'), executable: join(home, 'missing-command'), args: [], cwd: home, supervisorScript: resolve(process.cwd(), 'dist/job-supervisor.js') });
    fixtures.push({ home, connection: failed });
    expect((await eventually(() => failed.status(), (status) => status.state === 'failed')).exit?.reason).toMatch(/verify|spawn|ENOENT/i);
  });

  it('reports an immediately successful child as exited without claiming verified running', async () => {
    const { connection } = await launch(['-e', '']);
    const status = await eventually(() => connection.status(), (value) => value.state === 'exited');
    expect(status).toMatchObject({ state: 'exited', exit: { code: 0 } });
  });

  it('authenticates durable owner maintenance only after final output drain', async () => {
    const { connection } = await launch(['-e', 'process.stdout.write("final");']);
    const terminal = await eventually(() => connection.status(), (status) => status.state === 'exited');
    await expect(connection.maintainOwner(0)).resolves.toMatchObject({ jobId: 'managed-job', capBytes: 0, retainedBytes: 0, drained: true });
  });

  it('refuses retirement while its child is active', async () => {
    const { connection } = await launch(['-e', 'setInterval(() => {}, 1000)']);
    await expect(connection.retireOwner()).rejects.toMatchObject({ code: 'Invalid' });
  });

  it('expires terminal bytes on its trusted maintenance clock and replies before retirement closes', async () => {
    const home = await mkdtemp(join(tmpdir(), 'sessionplane-supervisor-expiry-'));
    const connection = await launchSupervisor({ jobId: 'managed-job', jobDirectory: join(home, 'jobs', 'managed-job'), executable: process.execPath, args: ['-e', 'process.stdout.write("old")'], cwd: home, supervisorScript: resolve(process.cwd(), 'dist/job-supervisor.js'), maintenanceIntervalMs: 10, maintenanceNowMs: Date.now() + 8 * 24 * 60 * 60 * 1000 });
    fixtures.push({ home, connection });
    const terminal = await eventually(() => connection.status(), (status) => status.state === 'exited');
    await eventually(() => connection.projection('managed-job'), (projection) => projection.retainedBytes === 0);
    await expect(connection.retireOwner()).resolves.toMatchObject({ capBytes: 0, retainedBytes: 0, drained: true });
    expect(JSON.parse(await readFile(join(home, 'jobs', 'managed-job', 'supervisor-retired.json'), 'utf8'))).toMatchObject({ version: 1, jobId: 'managed-job', nonce: expect.any(String), retiredAt: expect.any(String) });
    await eventuallyRejects(() => connection.status());
    await eventually(() => processIdentity(terminal.supervisor.pid), (identity) => identity === undefined);
  });

  it('never claims drain or permits retirement when terminal persistence fails', async () => {
    const home = await mkdtemp(join(tmpdir(), 'sessionplane-supervisor-terminal-fail-'));
    const connection = await launchSupervisor({ jobId: 'managed-job', jobDirectory: join(home, 'jobs', 'managed-job'), executable: process.execPath, args: ['-e', ''], cwd: home, supervisorScript: resolve(process.cwd(), 'dist/job-supervisor.js'), failTerminalPersistence: true, maintenanceNowMs: Date.now() + 8 * 24 * 60 * 60 * 1000 });
    fixtures.push({ home, connection });
    await eventually(() => connection.status(), (status) => status.state === 'exited');
    await expect(connection.maintainOwner()).resolves.toMatchObject({ drained: false });
    await expect(connection.retireOwner()).rejects.toMatchObject({ code: 'Invalid' });
  });

  it('gracefully stops when possible, escalates when ignored, and repeated stop is idempotent', async () => {
    const graceful = await launch(['-e', 'setInterval(() => {}, 1000)']);
    expect((await graceful.connection.stop()).state).toBe('stopping');
    expect((await eventually(() => graceful.connection.status(), (status) => status.state === 'stopped')).state).toBe('stopped');
    expect((await graceful.connection.stop()).state).toBe('stopped');

    const stubborn = await launch(['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"], 50);
    await new Promise((done) => setTimeout(done, 100));
    await stubborn.connection.stop();
    const stopped = await eventually(() => stubborn.connection.status(), (status) => status.state === 'stopped');
    expect(stopped.exit?.signal).toBe('SIGKILL');
    expect((await stubborn.connection.stop()).state).toBe('stopped');

    const forced = await launch(['-e', 'setInterval(() => {}, 1000)']);
    expect((await forced.connection.stop({ force: true })).state).toBe('stopping');
    expect((await eventually(() => forced.connection.status(), (status) => status.state === 'stopped')).exit?.signal).toBe('SIGKILL');
  });
});
