/**
 * Per-job process supervision.  This module deliberately does not use the job
 * registry: the supervisor is the single writer for a managed job's output,
 * while a reconnecting daemon uses the authenticated control endpoint below.
 */
import { createServer, connect, type Socket } from 'node:net';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { chmod, lstat, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export interface ProcessIdentity { pid: number; procStart: string; verifiedAt: string; }
export type SupervisorState = 'starting' | 'running' | 'stopping' | 'exited' | 'failed' | 'stopped' | 'lost';
export interface SupervisorStatus {
  state: SupervisorState;
  supervisor: ProcessIdentity;
  child?: ProcessIdentity;
  exit?: { code?: number; signal?: string; reason?: string };
}
export interface SupervisorLaunch {
  jobId: string;
  jobDirectory: string;
  executable: string;
  args: string[];
  cwd: string;
  /** Values are never written into the descriptor or status response. */
  environment?: Record<string, string>;
  graceMs?: number;
  /** Test seam; production uses the durable disk's fixed entry ceiling. */
  maxOutputIndexEntries?: number;
  /** Test seam; production batches output for 25ms before durable append. */
  outputFlushMs?: number;
  supervisorScript: string;
}
type Descriptor = { version: 1; host: '127.0.0.1'; port: number; token: string; supervisor: ProcessIdentity };
type LaunchFile = Omit<SupervisorLaunch, 'supervisorScript'>;
const DESCRIPTOR = 'supervisor.json';
const MAX_MESSAGE = 64 * 1024;

export class JobSupervisorError extends Error { constructor(message: string, readonly code: 'Invalid' | 'Unavailable' | 'Unauthenticated' | 'IdentityMismatch') { super(message); this.name = 'JobSupervisorError'; } }

export async function launchSupervisor(input: SupervisorLaunch): Promise<JobSupervisorConnection> {
  validateLaunch(input);
  const jobDirectory = resolve(input.jobDirectory);
  await mkdir(jobDirectory, { recursive: true, mode: 0o700 });
  const stat = await lstat(jobDirectory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new JobSupervisorError('Unsafe job supervisor directory.', 'Invalid');
  const { supervisorScript: _supervisorScript, ...launch } = input;
  const child = spawn(process.execPath, [input.supervisorScript, '--job-supervisor'], {
    detached: true,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    env: scrubSupervisorEnv(process.env),
  });
  child.send(launch satisfies LaunchFile);
  child.disconnect();
  child.unref();
  const descriptorPath = join(jobDirectory, DESCRIPTOR);
  for (let attempt = 0; attempt < 100; attempt++) {
    try { return await JobSupervisorConnection.fromDescriptor(descriptorPath); }
    catch (error) { if (attempt === 99) throw error; await delay(20); }
  }
  throw new JobSupervisorError('Supervisor did not publish its endpoint.', 'Unavailable');
}

export class JobSupervisorConnection {
  private constructor(readonly descriptorPath: string, private readonly descriptor: Descriptor) {}
  static async fromDescriptor(descriptorPath: string): Promise<JobSupervisorConnection> {
    let stat: Awaited<ReturnType<typeof lstat>>; let parsed: Descriptor;
    try { stat = await lstat(descriptorPath); parsed = JSON.parse(await readFile(descriptorPath, 'utf8')) as Descriptor; }
    catch { throw new JobSupervisorError('Supervisor descriptor is unavailable.', 'Unavailable'); }
    if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & 0o077) !== 0) throw new JobSupervisorError('Unsafe supervisor descriptor.', 'Unavailable');
    if (parsed.version !== 1 || parsed.host !== '127.0.0.1' || !Number.isInteger(parsed.port) || parsed.port < 1 || parsed.port > 65535 || !token(parsed.token) || !parsed.supervisor || !(await processMatches(parsed.supervisor))) throw new JobSupervisorError('Supervisor identity cannot be verified.', 'IdentityMismatch');
    return new JobSupervisorConnection(descriptorPath, parsed);
  }
  async status(): Promise<SupervisorStatus> { return this.request('status') as Promise<SupervisorStatus>; }
  async stop(): Promise<SupervisorStatus> { return this.request('stop') as Promise<SupervisorStatus>; }
  private request(method: 'status' | 'stop'): Promise<unknown> {
    return new Promise((resolveRequest, reject) => {
      const socket = connect({ host: this.descriptor.host, port: this.descriptor.port }); let data = '';
      socket.setTimeout(2_000);
      socket.on('connect', () => socket.write(`${JSON.stringify({ token: this.descriptor.token, method })}\n`));
      socket.on('data', (chunk) => { data += chunk.toString('utf8'); if (data.length > MAX_MESSAGE) socket.destroy(new Error('Supervisor response too large.')); const newline = data.indexOf('\n'); if (newline < 0) return; try { const response = JSON.parse(data.slice(0, newline)); socket.end(); if (response.ok) resolveRequest(response.result); else reject(new JobSupervisorError(String(response.error ?? 'Supervisor request failed.'), response.code ?? 'Unavailable')); } catch (error) { reject(error); } });
      socket.on('timeout', () => socket.destroy(new JobSupervisorError('Supervisor request timed out.', 'Unavailable')));
      socket.on('error', reject);
      socket.on('close', () => { if (!data.includes('\n')) reject(new JobSupervisorError('Supervisor closed without a response.', 'Unavailable')); });
    });
  }
}

/** Shared POSIX identity proof. A PID alone is never control authority. */
export async function processIdentity(pid: number): Promise<ProcessIdentity | undefined> {
  if (!Number.isInteger(pid) || pid < 1) return undefined;
  try { process.kill(pid, 0); } catch { return undefined; }
  const { execFile } = await import('node:child_process');
  const procStart = await new Promise<string>((done) => execFile('ps', ['-p', String(pid), '-o', 'lstart='], { env: { ...process.env, TZ: 'UTC' } }, (error, stdout) => done(error ? '' : stdout.trim())));
  return procStart ? { pid, procStart, verifiedAt: new Date().toISOString() } : undefined;
}
export async function processMatches(identity: ProcessIdentity): Promise<boolean> { const actual = await processIdentity(identity.pid); return actual?.procStart === identity.procStart; }

export async function runJobSupervisor(config: LaunchFile): Promise<void> {
  validateLaunch({ ...config, supervisorScript: process.argv[1] ?? '' });
  const supervisor = await processIdentity(process.pid);
  if (!supervisor) throw new Error('Could not verify supervisor identity.');
  const tokenValue = randomBytes(32).toString('base64url');
  // This is the sole writer for this job. A reconnecting daemon must ask this
  // supervisor to read output; it must never load/compact this disk concurrently.
  const output = await import('./job-output-disk.js').then(async ({ JobOutputDisk, MAX_OUTPUT_BYTES, MAX_CHUNK_BYTES, MAX_INDEX_ENTRIES }) => ({ disk: JobOutputDisk.forJob(dirname(dirname(config.jobDirectory)), config.jobId), MAX_OUTPUT_BYTES, MAX_CHUNK_BYTES, MAX_INDEX_ENTRIES }));
  await output.disk.load();
  let state: SupervisorState = 'starting'; let childIdentity: ProcessIdentity | undefined; let exit: SupervisorStatus['exit']; let stopping = false; let appendQueue: Promise<void> = Promise.resolve();
  const snapshot = (): SupervisorStatus => ({ state, supervisor, ...(childIdentity ? { child: childIdentity } : {}), ...(exit ? { exit } : {}) });
  const server = createServer((socket) => serve(socket, tokenValue, async (method) => {
    if (method === 'status') return snapshot();
    if (method !== 'stop') throw new JobSupervisorError('Unknown supervisor method.', 'Invalid');
    if (state === 'exited' || state === 'failed' || state === 'stopped' || state === 'lost') return snapshot();
    // This supervisor owns the ChildProcess handle. Once Node has reaped it,
    // never use a numeric PID again even if an OS probe has ambiguous time
    // precision (notably macOS `ps lstart`).
    if (child.exitCode !== null || child.signalCode !== null || !childIdentity || !(await processMatches(childIdentity))) { state = 'lost'; exit = { reason: 'process identity mismatch' }; return snapshot(); }
    if (!stopping) {
      stopping = true; state = 'stopping';
      if (!(await signalVerifiedGroup(childIdentity, 'SIGTERM'))) { state = 'lost'; exit = { reason: 'process identity changed before graceful stop' }; return snapshot(); }
      void delay(config.graceMs ?? 5_000).then(async () => {
        if (state !== 'stopping' || child.exitCode !== null || child.signalCode !== null || !childIdentity || !(await processMatches(childIdentity))) return;
        if (!(await signalVerifiedGroup(childIdentity, 'SIGKILL'))) { state = 'lost'; exit = { reason: 'process identity changed before escalation' }; }
      });
    }
    return snapshot();
  }));
  const child = spawn(config.executable, config.args, { cwd: config.cwd, env: childEnv(config.environment), detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let queuedBytes = 0; const highWaterBytes = 512 * 1024; const lowWaterBytes = 256 * 1024;
  const resumeIfDrained = () => { if (queuedBytes <= lowWaterBytes) { child.stdout?.resume(); child.stderr?.resume(); } };
  const indexLimit = config.maxOutputIndexEntries ?? output.MAX_INDEX_ENTRIES;
  const enqueue = (stream: 'stdout' | 'stderr', data: Buffer) => { appendQueue = appendQueue.then(async () => { for (let offset = 0; offset < data.length; offset += output.MAX_CHUNK_BYTES) { const part = data.subarray(offset, Math.min(data.length, offset + output.MAX_CHUNK_BYTES)); const manifest = output.disk.snapshot(); if (manifest.physicalEnd + part.length > output.MAX_OUTPUT_BYTES || manifest.entries.length >= indexLimit) { const entryStart = manifest.entries[Math.max(0, manifest.entries.length - Math.min(1024, Math.max(1, Math.floor(indexLimit / 2))))]?.logicalStart ?? manifest.logicalEnd; const keepFrom = Math.max(entryStart, manifest.logicalEnd - 1024 * 1024); await output.disk.rewriteKeepLogicalRanges([{ start: keepFrom, end: manifest.logicalEnd }]); } await output.disk.append(stream, part); } }).catch(() => { state = 'failed'; exit = { reason: 'durable output write failed' }; child.stdout?.pause(); child.stderr?.pause(); }).finally(() => { queuedBytes -= data.length; resumeIfDrained(); }); };
  const pending: Array<{ stream: 'stdout' | 'stderr'; data: Buffer }> = []; let flushTimer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => { if (flushTimer) { clearTimeout(flushTimer); flushTimer = undefined; } for (const batch of coalesceOutput(pending.splice(0))) enqueue(batch.stream, batch.data); };
  const write = (stream: 'stdout' | 'stderr', data: Buffer) => { queuedBytes += data.length; pending.push({ stream, data }); if (queuedBytes > highWaterBytes) { child.stdout?.pause(); child.stderr?.pause(); } if (!flushTimer) flushTimer = setTimeout(flush, config.outputFlushMs ?? 25); };
  child.stdout?.on('data', (data: Buffer) => write('stdout', data)); child.stderr?.on('data', (data: Buffer) => write('stderr', data));
  child.once('error', (error) => { state = 'failed'; exit = { reason: error.message }; });
  // `close` follows stdio closure, unlike `exit`; publishing terminal state
  // only then makes reconnect status truthful about every final output byte.
  // Keep the endpoint alive after close so a daemon down at exit can reconnect.
  child.once('close', async (code, signal) => { flush(); await appendQueue; if (state !== 'failed') { state = stopping ? 'stopped' : code === 0 ? 'exited' : 'failed'; exit = { ...(code === null ? {} : { code }), ...(signal ? { signal } : {}) }; } });
  childIdentity = child.pid === undefined ? undefined : await processIdentity(child.pid);
  if (!childIdentity) { state = 'failed'; exit = { reason: 'could not verify spawned child identity' }; }
  else if (state === 'starting') state = 'running';
  await new Promise<void>((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => done()); });
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('No supervisor control address.');
  await atomicPrivate(join(config.jobDirectory, DESCRIPTOR), JSON.stringify({ version: 1, host: '127.0.0.1', port: address.port, token: tokenValue, supervisor } satisfies Descriptor));
}

function serve(socket: Socket, expectedToken: string, handler: (method: string) => Promise<unknown>) {
  let input = ''; socket.on('data', async (chunk) => { input += chunk.toString('utf8'); if (input.length > MAX_MESSAGE) return socket.destroy(); const newline = input.indexOf('\n'); if (newline < 0) return; try { const request = JSON.parse(input.slice(0, newline)); if (!tokenEqual(expectedToken, request.token)) throw new JobSupervisorError('Supervisor authentication failed.', 'Unauthenticated'); const result = await handler(request.method); socket.end(`${JSON.stringify({ ok: true, result })}\n`); } catch (error) { const e = error instanceof JobSupervisorError ? error : new JobSupervisorError('Invalid supervisor request.', 'Invalid'); socket.end(`${JSON.stringify({ ok: false, error: e.message, code: e.code })}\n`); } });
}
export async function signalVerifiedGroup(identity: ProcessIdentity, signal: NodeJS.Signals, send: (groupPid: number, signal: NodeJS.Signals) => void = (groupPid, value) => process.kill(groupPid, value)): Promise<boolean> { if (!(await processMatches(identity))) return false; try { send(-identity.pid, signal); return true; } catch { return false; } }
/** Merge only adjacent chunks: stdout/stderr ordering is durable output data. */
export function coalesceOutput(chunks: readonly { stream: 'stdout' | 'stderr'; data: Buffer }[]): Array<{ stream: 'stdout' | 'stderr'; data: Buffer }> { const result: Array<{ stream: 'stdout' | 'stderr'; data: Buffer }> = []; for (const chunk of chunks) { const last = result[result.length - 1]; if (last?.stream === chunk.stream) last.data = Buffer.concat([last.data, chunk.data]); else result.push({ stream: chunk.stream, data: Buffer.from(chunk.data) }); } return result; }
function childEnv(extra: Record<string, string> | undefined): NodeJS.ProcessEnv { const safe = scrubSupervisorEnv(process.env); for (const [key, value] of Object.entries(extra ?? {})) { if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || key === 'NODE_OPTIONS' || key.startsWith('NODE_') || key.startsWith('VSCODE_') || typeof value !== 'string') throw new JobSupervisorError('Unsafe managed-job environment.', 'Invalid'); safe[key] = value; } return safe; }
function scrubSupervisorEnv(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv { const result: NodeJS.ProcessEnv = {}; for (const key of ['PATH', 'HOME', 'TMPDIR', 'LANG']) if (source[key]) result[key] = source[key]; for (const [key, value] of Object.entries(source)) if (key.startsWith('LC_') && value) result[key] = value; return result; }
function validateLaunch(input: SupervisorLaunch) { if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(input.jobId) || !input.executable || input.executable.length > 4_096 || !Array.isArray(input.args) || input.args.length > 256 || input.args.some((arg) => typeof arg !== 'string' || arg.length > 8_192) || !input.cwd || input.cwd.length > 4_096 || !input.supervisorScript || input.supervisorScript.length > 4_096 || JSON.stringify(input.environment ?? {}).length > 64 * 1024 || (input.maxOutputIndexEntries !== undefined && (!Number.isInteger(input.maxOutputIndexEntries) || input.maxOutputIndexEntries < 2 || input.maxOutputIndexEntries > 4096)) || (input.outputFlushMs !== undefined && (!Number.isInteger(input.outputFlushMs) || input.outputFlushMs < 0 || input.outputFlushMs > 1_000))) throw new JobSupervisorError('Invalid managed job launch.', 'Invalid'); }
function token(value: unknown): value is string { return typeof value === 'string' && /^[A-Za-z0-9_-]{40,}$/.test(value); }
function tokenEqual(expected: string, supplied: unknown) { if (!token(supplied)) return false; const a = Buffer.from(expected); const b = Buffer.from(supplied); return a.length === b.length && timingSafeEqual(a, b); }
async function atomicPrivate(path: string, contents: string) { const temp = `${path}.${randomBytes(8).toString('hex')}.tmp`; await writeFile(temp, contents, { mode: 0o600 }); await chmod(temp, 0o600); await rename(temp, path); await chmod(path, 0o600); }
