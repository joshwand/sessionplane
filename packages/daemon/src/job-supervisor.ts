/**
 * Per-job process supervision.  This module deliberately does not use the job
 * registry: the supervisor is the single writer for a managed job's output,
 * while a reconnecting daemon uses the authenticated control endpoint below.
 */
import { createServer, connect, type Socket } from 'node:net';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { chmod, lstat, mkdir, open, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { JobOutputStore, JobOutputStoreError, type AckAgentRequest, type ReadOutputRequest, type ReadOutputResult, type OutputProjection } from './job-output-store.js';

export interface ProcessIdentity { pid: number; procStart: string; verifiedAt: string; }
export type SupervisorState = 'starting' | 'running' | 'stopping' | 'exited' | 'failed' | 'stopped' | 'lost' | 'unknown';
export interface SupervisorStatus {
  jobId: string;
  state: SupervisorState;
  supervisor: ProcessIdentity;
  child?: ProcessIdentity;
  exit?: { code?: number; signal?: string; reason?: string };
}
export interface SupervisorMaintenance { jobId: string; nonce: string; capBytes: number; retainedBytes: number; generation: number; terminalAt?: string; drained: boolean; }
export interface SupervisorStopOptions { force?: boolean; }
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
  /** Preassigned durable owner identity for capacity reservations. */
  supervisorNonce?: string;
  initialOutputCapBytes?: number;
  maintenanceIntervalMs?: number;
  /** Internal test seams; never accepted from RPC clients. */
  maintenanceNowMs?: number;
  failTerminalPersistence?: boolean;
  supervisorScript: string;
}
type Descriptor = { version: 1; jobId: string; nonce: string; host: '127.0.0.1'; port: number; token: string; supervisor: ProcessIdentity };
type OwnerMarker = { version: 2; jobId: string; nonce: string };
/** Survives the control listener closing, so coordinator recovery never infers
 * retirement merely from an unreachable supervisor. */
type RetiredOwnerMarker = { version: 1; jobId: string; nonce: string; retiredAt: string };
export type SupervisorLaunchConfig = Omit<SupervisorLaunch, 'supervisorScript' | 'supervisorNonce'> & { supervisorNonce: string };
const DESCRIPTOR = 'supervisor.json';
const OWNER_MARKER = 'supervisor-owner.json';
const RETIRED_OWNER_MARKER = 'supervisor-retired.json';
const MAX_REQUEST = 64 * 1024;
// A 64KiB decoded read can expand as HTML/binary escaping and JSON encoding.
// Keep the API read ceiling while bounding the authenticated wire response.
const MAX_RESPONSE = 512 * 1024;

export class JobSupervisorError extends Error { constructor(message: string, readonly code: 'Invalid' | 'Unavailable' | 'Unauthenticated' | 'IdentityMismatch' | 'CursorInvalid' | 'CursorConflict' | 'LimitExceeded' | 'Corrupt') { super(message); this.name = 'JobSupervisorError'; } }

export async function launchSupervisor(input: SupervisorLaunch): Promise<JobSupervisorConnection> {
  validateLaunch(input);
  const jobDirectory = resolve(input.jobDirectory);
  await mkdir(jobDirectory, { recursive: true, mode: 0o700 });
  const stat = await lstat(jobDirectory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new JobSupervisorError('Unsafe job supervisor directory.', 'Invalid');
  // Durable reservation precedes process launch, so a daemon restart never
  // mistakes a live supervisor's disk for a legacy daemon-owned store.
  const supervisorNonce = input.supervisorNonce ?? randomBytes(32).toString('base64url');
  await atomicPrivate(join(jobDirectory, OWNER_MARKER), JSON.stringify({ version: 2, jobId: input.jobId, nonce: supervisorNonce } satisfies OwnerMarker));
  const { supervisorScript: _supervisorScript, ...launch } = input;
  const child = spawn(process.execPath, [input.supervisorScript, '--job-supervisor'], {
    detached: true,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    env: { ...scrubSupervisorEnv(process.env), ...inheritedTlsEnv(process.env) },
  });
  child.send({ ...launch, supervisorNonce } satisfies SupervisorLaunchConfig);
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
    if (parsed.version !== 1 || parsed.jobId !== basename(dirname(resolve(descriptorPath))) || !nonce(parsed.nonce) || parsed.host !== '127.0.0.1' || !Number.isInteger(parsed.port) || parsed.port < 1 || parsed.port > 65535 || !token(parsed.token) || !identitySchema.safeParse(parsed.supervisor).success) throw new JobSupervisorError('Supervisor descriptor is invalid.', 'Unavailable');
    const marker = await ownerMarker(dirname(descriptorPath));
    if (marker?.jobId !== parsed.jobId || marker.nonce !== parsed.nonce) throw new JobSupervisorError('Supervisor descriptor is not bound to this job.', 'Unavailable');
    const verification = await verifyProcessIdentity(parsed.supervisor);
    if (verification === 'absent' || verification === 'mismatched') throw new JobSupervisorError('Supervisor identity no longer matches.', 'IdentityMismatch');
    if (verification === 'unavailable') throw new JobSupervisorError('Supervisor identity cannot currently be verified.', 'Unavailable');
    return new JobSupervisorConnection(descriptorPath, parsed);
  }
  async status(): Promise<SupervisorStatus> { return supervisorStatus(await this.request('status'), this.descriptor); }
  async stop(options: SupervisorStopOptions = {}): Promise<SupervisorStatus> { return supervisorStatus(await this.request('stop', options), this.descriptor); }
  async readOutput(request: ReadOutputRequest): Promise<ReadOutputResult> { return readResult(await this.request('readOutput', request), request.jobId); }
  async readOutputTail(request: ReadOutputRequest): Promise<ReadOutputResult> { return readResult(await this.request('readOutputTail', request), request.jobId); }
  async projection(jobId: string, sessionId?: string): Promise<OutputProjection> { return projectionResult(await this.request('projection', { jobId, ...(sessionId === undefined ? {} : { sessionId }) }), jobId); }
  async ackAgent(request: AckAgentRequest): Promise<string> { return ackResult(await this.request('ackAgent', request)); }
  async maintainOwner(capBytes?: number): Promise<SupervisorMaintenance> { return maintenanceResult(await this.request('maintainOwner', capBytes === undefined ? {} : { capBytes }), this.descriptor); }
  async retireOwner(): Promise<SupervisorMaintenance> { return maintenanceResult(await this.request('retireOwner', {}), this.descriptor); }
  private request(method: 'status' | 'stop' | 'readOutput' | 'readOutputTail' | 'projection' | 'ackAgent' | 'maintainOwner' | 'retireOwner', params?: unknown): Promise<any> {
    return new Promise((resolveRequest, reject) => {
      const socket = connect({ host: this.descriptor.host, port: this.descriptor.port }); let data = '';
      let settled = false;
      socket.setEncoding('utf8');
      socket.setTimeout(2_000);
      socket.on('connect', () => socket.write(`${JSON.stringify({ token: this.descriptor.token, method, ...(params === undefined ? {} : { params }) })}\n`));
      socket.on('data', (chunk) => { if (settled) return; data += chunk; if (Buffer.byteLength(data) > MAX_RESPONSE) return socket.destroy(new Error('Supervisor response too large.')); const newline = data.indexOf('\n'); if (newline < 0) return; settled = true; socket.pause(); try { const response = JSON.parse(data.slice(0, newline)); socket.end(); if (response?.ok === true) resolveRequest(response.result); else if (response?.ok === false && typeof response.error === 'string' && errorCode(response.code)) reject(new JobSupervisorError(response.error, response.code)); else reject(new JobSupervisorError('Invalid supervisor response.', 'Unavailable')); } catch { reject(new JobSupervisorError('Invalid supervisor response.', 'Unavailable')); } });
      socket.on('timeout', () => socket.destroy(new JobSupervisorError('Supervisor request timed out.', 'Unavailable')));
      socket.on('error', reject);
      socket.on('close', () => { if (!data.includes('\n')) reject(new JobSupervisorError('Supervisor closed without a response.', 'Unavailable')); });
    });
  }
}

/** Shared POSIX identity proof. A PID alone is never control authority. */
export async function processIdentity(pid: number): Promise<ProcessIdentity | undefined> {
  const observed = await observeProcessIdentity(pid);
  return observed.kind === 'verified' ? observed.identity : undefined;
}
type ProcessIdentityObservation = { kind: 'verified'; identity: ProcessIdentity } | { kind: 'absent' } | { kind: 'unavailable' };
async function observeProcessIdentity(pid: number): Promise<ProcessIdentityObservation> {
  if (!Number.isInteger(pid) || pid < 1) return { kind: 'absent' };
  try { process.kill(pid, 0); } catch (error: any) { return error?.code === 'ESRCH' ? { kind: 'absent' } : { kind: 'unavailable' }; }
  const { execFile } = await import('node:child_process');
  const procStart = await new Promise<string | undefined>((done) => execFile('ps', ['-p', String(pid), '-o', 'lstart='], { env: { ...process.env, TZ: 'UTC' } }, (error, stdout) => done(error ? undefined : stdout.trim())));
  return procStart ? { kind: 'verified', identity: { pid, procStart, verifiedAt: new Date().toISOString() } } : { kind: 'unavailable' };
}
/** Distinguishes a proven stale identity from an observation that could not run. */
export async function verifyProcessIdentity(identity: ProcessIdentity): Promise<'matched' | 'absent' | 'mismatched' | 'unavailable'> {
  const observed = await observeProcessIdentity(identity.pid);
  if (observed.kind !== 'verified') return observed.kind;
  return observed.identity.procStart === identity.procStart ? 'matched' : 'mismatched';
}
export async function processMatches(identity: ProcessIdentity): Promise<boolean> { return (await verifyProcessIdentity(identity)) === 'matched'; }

export async function runJobSupervisor(config: SupervisorLaunchConfig): Promise<void> {
  validateLaunch({ ...config, supervisorScript: process.argv[1] ?? '' });
  if (!nonce(config.supervisorNonce)) throw new JobSupervisorError('Invalid supervisor launch binding.', 'Invalid');
  const supervisor = await processIdentity(process.pid);
  if (!supervisor) throw new Error('Could not verify supervisor identity.');
  const tokenValue = randomBytes(32).toString('base64url');
  // This is the sole writer for this job. A reconnecting daemon must ask this
  // supervisor to read output; it must never load/compact this disk concurrently.
  const output = new JobOutputStore(dirname(dirname(config.jobDirectory)), { jobId: config.jobId, ...(config.maxOutputIndexEntries === undefined ? {} : { maxIndexEntries: config.maxOutputIndexEntries }) });
  await output.load();
  if (config.initialOutputCapBytes !== undefined) await output.maintainOwner(config.jobId, config.initialOutputCapBytes);
  let state: SupervisorState = 'starting'; let childIdentity: ProcessIdentity | undefined; let exit: SupervisorStatus['exit']; let stopping = false; let awaitingChildIdentity = false; let identityUnavailable = false; let outputUnavailable = false; let appendQueue: Promise<void> = Promise.resolve();
  let resolveChildClose: (() => void) | undefined; let finalOutputDrained = false;
  const childClosed = new Promise<void>((resolve) => { resolveChildClose = resolve; });
  const snapshot = (): SupervisorStatus => ({ jobId: config.jobId, state, supervisor, ...(childIdentity ? { child: childIdentity } : {}), ...(exit ? { exit } : {}) });
  const server = createServer((socket) => serve(socket, tokenValue, async (method, params, afterReply) => {
    if (method === 'status') { if (!terminal(state)) await refreshChildIdentity(false); return snapshot(); }
    if (method === 'readOutput') return output.readOutput(validateOutputRead(params, config.jobId));
    if (method === 'readOutputTail') return output.readOutputTail(validateOutputRead(params, config.jobId));
    if (method === 'projection') { const p = validateProjection(params, config.jobId); return output.projection(p.jobId, p.sessionId); }
    if (method === 'ackAgent') return output.ackAgent(validateAck(params, config.jobId));
    if (method === 'maintainOwner') {
      const p = params as { capBytes?: unknown }; if (!p || (p.capBytes !== undefined && (typeof p.capBytes !== 'number' || !Number.isSafeInteger(p.capBytes) || p.capBytes < 0 || p.capBytes > 8 * 1024 * 1024))) throw new JobSupervisorError('Invalid owner maintenance request.', 'Invalid');
      const result = await output.maintainOwner(config.jobId, p.capBytes as number | undefined);
      return { ...result, nonce: config.supervisorNonce, drained: finalOutputDrained && !outputUnavailable } satisfies SupervisorMaintenance;
    }
    if (method === 'retireOwner') {
      if (!terminal(state) || !finalOutputDrained || outputUnavailable) throw new JobSupervisorError('Owner output is not finally drained.', 'Invalid');
      const proof = await output.maintainOwner(config.jobId);
      if (!proof.terminalAt || (config.maintenanceNowMs ?? Date.now()) - Date.parse(proof.terminalAt) < 7 * 24 * 60 * 60 * 1000) throw new JobSupervisorError('Owner output has not reached expiry.', 'Invalid');
      const retired = await output.maintainOwner(config.jobId, 0);
      await atomicPrivate(join(config.jobDirectory, RETIRED_OWNER_MARKER), JSON.stringify({ version: 1, jobId: config.jobId, nonce: config.supervisorNonce, retiredAt: new Date(config.maintenanceNowMs ?? Date.now()).toISOString() } satisfies RetiredOwnerMarker));
      // Closing the listener during the request can leave its connection in
      // server.close()'s active-connection set. Run it only after this reply
      // has flushed; do not await the close from the request handler.
      afterReply(() => { void new Promise<void>((done) => server.close(() => done())); });
      return { ...retired, nonce: config.supervisorNonce, drained: true } satisfies SupervisorMaintenance;
    }
    if (method !== 'stop') throw new JobSupervisorError('Unknown supervisor method.', 'Invalid');
    const { force } = validateStop(params);
    if (terminal(state) || (state === 'unknown' && !outputUnavailable)) return snapshot();
    await refreshChildIdentity();
    if (terminal(state) || (state === 'unknown' && !outputUnavailable)) return snapshot();
    // This supervisor owns the ChildProcess handle. Once Node has reaped it,
    // never use a numeric PID again even if an OS probe has ambiguous time
    // precision (notably macOS `ps lstart`).
    if (child.exitCode !== null || child.signalCode !== null) { await childClosed; return snapshot(); }
    if (!childIdentity) { state = 'unknown'; exit = { reason: 'process identity is unavailable' }; return snapshot(); }
    const verification = await verifyProcessIdentity(childIdentity);
    if (verification !== 'matched') { state = verification === 'unavailable' ? 'unknown' : 'lost'; exit = { reason: verification === 'unavailable' ? 'process identity is unavailable' : 'process identity mismatch' }; return snapshot(); }
    if (!stopping || force) {
      const wasStopping = stopping;
      stopping = true; state = 'stopping';
      const signal = force ? 'SIGKILL' : 'SIGTERM';
      if (!(await signalVerifiedGroup(childIdentity, signal))) { state = 'unknown'; exit = { reason: 'process identity could not be verified before stop' }; return snapshot(); }
      if (force) return snapshot();
      if (!wasStopping) void delay(config.graceMs ?? 5_000).then(async () => {
        if (state !== 'stopping' || child.exitCode !== null || child.signalCode !== null || !childIdentity) return;
        const escalation = await verifyProcessIdentity(childIdentity);
        if (escalation !== 'matched') { state = escalation === 'unavailable' ? 'unknown' : 'lost'; exit = { reason: escalation === 'unavailable' ? 'process identity is unavailable before escalation' : 'process identity changed before escalation' }; return; }
        if (!(await signalVerifiedGroup(childIdentity, 'SIGKILL'))) { state = 'unknown'; exit = { reason: 'process identity could not be verified before escalation' }; }
      });
    }
    return snapshot();
  }));
  const child = spawn(config.executable, config.args, { cwd: config.cwd, env: childEnv(config.environment), detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const refreshChildIdentity = async (awaitClose = true) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      // A child can be reaped while its final stdout/stderr bytes still wait
      // behind durable output compaction. Status must keep answering during
      // that interval, but cannot claim the terminal projection is complete.
      if (!awaitClose) {
        state = 'unknown';
        exit = { reason: 'final output is still being persisted' };
        return;
      }
      await childClosed;
      return;
    }
    if (childIdentity === undefined) {
      if (!awaitingChildIdentity || child.pid === undefined) return;
      const identity = await processIdentity(child.pid);
      if (child.exitCode !== null || child.signalCode !== null) { await childClosed; return; }
      if (!identity) return;
      childIdentity = identity; awaitingChildIdentity = false; identityUnavailable = false;
      if (state === 'starting' || (state === 'unknown' && !outputUnavailable)) { state = stopping ? 'stopping' : 'running'; exit = undefined; }
      return;
    }
    const verification = await verifyProcessIdentity(childIdentity);
    if (child.exitCode !== null || child.signalCode !== null) { await childClosed; return; }
    if (verification === 'matched') { if (state === 'unknown' && identityUnavailable && !outputUnavailable) { identityUnavailable = false; state = stopping ? 'stopping' : 'running'; exit = undefined; } return; }
    identityUnavailable = verification === 'unavailable';
    state = verification === 'unavailable' ? 'unknown' : 'lost';
    exit = { reason: verification === 'unavailable' ? 'process identity is unavailable' : 'process identity mismatch' };
  };
  let queuedBytes = 0; const highWaterBytes = 512 * 1024; const lowWaterBytes = 256 * 1024;
  const resumeIfDrained = () => { if (queuedBytes <= lowWaterBytes) { child.stdout?.resume(); child.stderr?.resume(); } };
  const enqueue = (stream: 'stdout' | 'stderr', data: Buffer) => { appendQueue = appendQueue.then(async () => { await output.append(config.jobId, stream, data); }).catch(() => { outputUnavailable = true; if (state === 'running' || state === 'starting' || state === 'stopping') { state = 'unknown'; exit = { reason: 'durable output write failed' }; } child.stdout?.pause(); child.stderr?.pause(); }).finally(() => { queuedBytes -= data.length; resumeIfDrained(); }); };
  const pending: Array<{ stream: 'stdout' | 'stderr'; data: Buffer }> = []; let flushTimer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => { if (flushTimer) { clearTimeout(flushTimer); flushTimer = undefined; } for (const batch of coalesceOutput(pending.splice(0))) enqueue(batch.stream, batch.data); };
  const write = (stream: 'stdout' | 'stderr', data: Buffer) => { queuedBytes += data.length; pending.push({ stream, data }); if (queuedBytes > highWaterBytes) { child.stdout?.pause(); child.stderr?.pause(); } if (!flushTimer) flushTimer = setTimeout(flush, config.outputFlushMs ?? 25); };
  child.stdout?.on('data', (data: Buffer) => write('stdout', data)); child.stderr?.on('data', (data: Buffer) => write('stderr', data));
  child.once('error', (error) => { state = 'failed'; exit = { reason: error.message }; });
  // `close` follows stdio closure, unlike `exit`; publishing terminal state
  // only then makes reconnect status truthful about every final output byte.
  // Keep the endpoint alive after close so a daemon down at exit can reconnect.
  child.once('close', async (code, signal) => { try { flush(); await appendQueue; if (config.failTerminalPersistence) throw new Error('injected terminal persistence failure'); await output.setTerminal(config.jobId); finalOutputDrained = true; } catch { outputUnavailable = true; } if (state !== 'failed') { state = stopping ? 'stopped' : code === 0 ? 'exited' : 'failed'; exit = { ...(code === null ? {} : { code }), ...(signal ? { signal } : {}) }; } resolveChildClose?.(); });
  childIdentity = child.pid === undefined ? undefined : await processIdentity(child.pid);
  if (!childIdentity) {
    // A very short-lived successful child can be reaped before `ps` supplies
    // start evidence. Wait for its close result; never downgrade it to a
    // failed launch or claim it was verified running.
    if (child.exitCode !== null || child.signalCode !== null) await childClosed;
    else { awaitingChildIdentity = true; identityUnavailable = true; state = 'unknown'; exit = { reason: 'process identity is unavailable' }; }
  }
  else if (state === 'starting') state = 'running';
  await new Promise<void>((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => done()); });
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('No supervisor control address.');
  await atomicPrivate(join(config.jobDirectory, DESCRIPTOR), JSON.stringify({ version: 1, jobId: config.jobId, nonce: config.supervisorNonce, host: '127.0.0.1', port: address.port, token: tokenValue, supervisor } satisfies Descriptor));
  let maintenanceInFlight = false;
  const runMaintenance = () => {
    if (maintenanceInFlight) return;
    maintenanceInFlight = true;
    void output.maintain(new Date(config.maintenanceNowMs ?? Date.now()))
      .catch(() => { outputUnavailable = true; })
      .finally(() => { maintenanceInFlight = false; });
  };
  const interval = setInterval(runMaintenance, config.maintenanceIntervalMs ?? 60 * 60 * 1000);
  interval.unref(); server.once('close', () => clearInterval(interval));
}

function serve(socket: Socket, expectedToken: string, handler: (method: string, params: unknown, afterReply: (callback: () => void) => void) => Promise<unknown>) {
  let input = ''; let settled = false; socket.setEncoding('utf8'); socket.on('data', async (chunk) => { if (settled) return; input += chunk; if (Buffer.byteLength(input) > MAX_REQUEST) return socket.destroy(); const newline = input.indexOf('\n'); if (newline < 0) return; settled = true; socket.pause(); try { const request = JSON.parse(input.slice(0, newline)); if (!request || typeof request.method !== 'string' || !tokenEqual(expectedToken, request.token)) throw new JobSupervisorError('Supervisor authentication failed.', 'Unauthenticated'); let afterReply: (() => void) | undefined; const result = await handler(request.method, request.params, (callback) => { afterReply = callback; }); const response = `${JSON.stringify({ ok: true, result })}\n`; if (Buffer.byteLength(response) > MAX_RESPONSE) throw new JobSupervisorError('Supervisor response exceeds limit.', 'Invalid'); socket.end(response, () => afterReply?.()); } catch (error) { const e = error instanceof JobSupervisorError ? error : error instanceof JobOutputStoreError ? new JobSupervisorError(error.message, error.code) : new JobSupervisorError('Invalid supervisor request.', 'Invalid'); socket.end(`${JSON.stringify({ ok: false, error: e.message, code: e.code })}\n`); } });
}
function validateOutputRead(value: unknown, jobId: string): ReadOutputRequest { const p = value as ReadOutputRequest; if (!p || p.jobId !== jobId || (p.after !== undefined && (typeof p.after !== 'string' || !p.after)) || (p.before !== undefined && (typeof p.before !== 'string' || !p.before)) || (p.maxBytes !== undefined && (!Number.isSafeInteger(p.maxBytes) || p.maxBytes < 1)) || (p.maxLines !== undefined && (!Number.isSafeInteger(p.maxLines) || p.maxLines < 1))) throw new JobSupervisorError('Invalid output read request.', 'Invalid'); if ((p.maxBytes !== undefined && p.maxBytes > 64 * 1024) || (p.maxLines !== undefined && p.maxLines > 1_000)) throw new JobSupervisorError('Output read exceeds limit.', 'LimitExceeded'); return p; }
function validateProjection(value: unknown, jobId: string) { const p = value as { jobId?: unknown; sessionId?: unknown }; if (!p || p.jobId !== jobId || (p.sessionId !== undefined && (typeof p.sessionId !== 'string' || !p.sessionId || p.sessionId.length > 512))) throw new JobSupervisorError('Invalid output projection request.', 'Invalid'); return p as { jobId: string; sessionId?: string }; }
function validateAck(value: unknown, jobId: string): AckAgentRequest { const p = value as AckAgentRequest; if (!p || p.jobId !== jobId || typeof p.sessionId !== 'string' || !p.sessionId || p.sessionId.length > 512 || typeof p.through !== 'string' || !p.through || (p.expectedPrevious !== undefined && (typeof p.expectedPrevious !== 'string' || !p.expectedPrevious))) throw new JobSupervisorError('Invalid output acknowledgement.', 'Invalid'); return p; }
const cursor = z.string().min(1).max(512);
const identitySchema = z.object({ pid: z.number().int().positive(), procStart: z.string().min(1).max(512), verifiedAt: z.string().min(1).max(128) }).strip();
const supervisorStatusSchema = z.object({
  jobId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/),
  state: z.enum(['starting', 'running', 'stopping', 'exited', 'failed', 'stopped', 'lost', 'unknown']),
  supervisor: identitySchema,
  child: identitySchema.optional(),
  exit: z.object({ code: z.number().int().optional(), signal: z.string().min(1).max(128).optional(), reason: z.string().min(1).max(1024).optional() }).strip().optional(),
}).strip().superRefine((value, context) => {
  if ((value.state === 'running' || value.state === 'stopping') && value.child === undefined)
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Live supervisor status requires child identity.' });
});
const chunk = z.object({ stream: z.enum(['stdout', 'stderr', 'combined']), text: z.string(), start: cursor, end: cursor, at: z.string().max(128), binary: z.boolean().optional(), controls: z.boolean().optional() }).strip();
const readSchema = z.object({ jobId: z.string().min(1).max(128), chunks: z.array(chunk).max(1000), start: cursor, end: cursor, hasMore: z.boolean(), truncated: z.boolean(), removedUnread: z.array(z.object({ start: cursor, end: cursor }).strip()) }).strip();
const projectionSchema = z.object({ jobId: z.string().min(1).max(128), start: z.string(), end: z.string(), startCursor: cursor, endCursor: cursor, unreadBytes: z.number().int().nonnegative(), retainedBytes: z.number().int().nonnegative(), removedUnreadBytes: z.number().int().nonnegative(), removedUnread: z.array(z.object({ start: cursor, end: cursor }).strip()), readerCursor: cursor, lastOutputAt: z.string().optional(), terminalAt: z.string().optional() }).strip();
function unavailable<T>(parsed: z.SafeParseReturnType<unknown, T>): T { if (!parsed.success) throw new JobSupervisorError('Supervisor response is unavailable.', 'Unavailable'); return parsed.data; }
function supervisorStatus(value: unknown, expected: Descriptor): SupervisorStatus {
  const result = unavailable(supervisorStatusSchema.safeParse(value));
  if (result.jobId !== expected.jobId || result.supervisor.pid !== expected.supervisor.pid || result.supervisor.procStart !== expected.supervisor.procStart)
    throw new JobSupervisorError('Supervisor response is unavailable.', 'Unavailable');
  return result as SupervisorStatus;
}
function maintenanceResult(value: unknown, expected: Descriptor): SupervisorMaintenance {
  const result = value as SupervisorMaintenance;
  if (!result || result.jobId !== expected.jobId || result.nonce !== expected.nonce || !Number.isSafeInteger(result.capBytes) || result.capBytes < 0 || result.capBytes > 8 * 1024 * 1024 || !Number.isSafeInteger(result.retainedBytes) || result.retainedBytes < 0 || result.retainedBytes > result.capBytes || !Number.isSafeInteger(result.generation) || result.generation < 0 || typeof result.drained !== 'boolean' || (result.terminalAt !== undefined && (typeof result.terminalAt !== 'string' || Number.isNaN(Date.parse(result.terminalAt))))) throw new JobSupervisorError('Invalid owner maintenance response.', 'Unavailable');
  return result;
}
function readResult(value: unknown, jobId: string): ReadOutputResult { const result = unavailable(readSchema.safeParse(value)); if (result.jobId !== jobId) throw new JobSupervisorError('Supervisor response is unavailable.', 'Unavailable'); return result as unknown as ReadOutputResult; }
function projectionResult(value: unknown, jobId: string): OutputProjection { const result = unavailable(projectionSchema.safeParse(value)); if (result.jobId !== jobId) throw new JobSupervisorError('Supervisor response is unavailable.', 'Unavailable'); return result as unknown as OutputProjection; }
function ackResult(value: unknown): string { return unavailable(cursor.safeParse(value)); }
function validateStop(value: unknown): SupervisorStopOptions { const parsed = z.object({ force: z.boolean().optional() }).strip().safeParse(value ?? {}); if (!parsed.success) throw new JobSupervisorError('Invalid supervisor stop request.', 'Invalid'); return parsed.data.force === undefined ? {} : { force: parsed.data.force }; }
function terminal(state: SupervisorState): boolean { return state === 'exited' || state === 'failed' || state === 'stopped' || state === 'lost'; }
export async function signalVerifiedGroup(identity: ProcessIdentity, signal: NodeJS.Signals, send: (groupPid: number, signal: NodeJS.Signals) => void = (groupPid, value) => process.kill(groupPid, value)): Promise<boolean> { if (!(await processMatches(identity))) return false; try { send(-identity.pid, signal); return true; } catch { return false; } }
/** Merge only adjacent chunks: stdout/stderr ordering is durable output data. */
export function coalesceOutput(chunks: readonly { stream: 'stdout' | 'stderr'; data: Buffer }[]): Array<{ stream: 'stdout' | 'stderr'; data: Buffer }> { const result: Array<{ stream: 'stdout' | 'stderr'; data: Buffer }> = []; for (const chunk of chunks) { const last = result[result.length - 1]; if (last?.stream === chunk.stream) last.data = Buffer.concat([last.data, chunk.data]); else result.push({ stream: chunk.stream, data: Buffer.from(chunk.data) }); } return result; }
function childEnv(extra: Record<string, string> | undefined): NodeJS.ProcessEnv { const safe = scrubSupervisorEnv(process.env); for (const [key, value] of Object.entries(extra ?? {})) { if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || key === 'NODE_OPTIONS' || key.startsWith('NODE_') || key.startsWith('VSCODE_') || typeof value !== 'string') throw new JobSupervisorError('Unsafe managed-job environment.', 'Invalid'); safe[key] = value; } return safe; }
/** The supervisor process (not the managed job it runs) keeps the daemon's system-certificate setting. */
function inheritedTlsEnv(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv { const value = source['NODE_USE_SYSTEM_CA']; return value === undefined ? {} : { NODE_USE_SYSTEM_CA: value }; }
function scrubSupervisorEnv(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv { const result: NodeJS.ProcessEnv = {}; for (const key of ['PATH', 'HOME', 'TMPDIR', 'LANG']) if (source[key]) result[key] = source[key]; for (const [key, value] of Object.entries(source)) if (key.startsWith('LC_') && value) result[key] = value; return result; }
function validateLaunch(input: SupervisorLaunch) { if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(input.jobId) || !input.executable || input.executable.length > 4_096 || !Array.isArray(input.args) || input.args.length > 256 || input.args.some((arg) => typeof arg !== 'string' || arg.length > 8_192) || !input.cwd || input.cwd.length > 4_096 || !input.supervisorScript || input.supervisorScript.length > 4_096 || JSON.stringify(input.environment ?? {}).length > 64 * 1024 || (input.maxOutputIndexEntries !== undefined && (!Number.isInteger(input.maxOutputIndexEntries) || input.maxOutputIndexEntries < 2 || input.maxOutputIndexEntries > 4096)) || (input.outputFlushMs !== undefined && (!Number.isInteger(input.outputFlushMs) || input.outputFlushMs < 0 || input.outputFlushMs > 1_000)) || (input.maintenanceIntervalMs !== undefined && (!Number.isSafeInteger(input.maintenanceIntervalMs) || input.maintenanceIntervalMs < 1 || input.maintenanceIntervalMs > 24 * 60 * 60 * 1000)) || (input.supervisorNonce !== undefined && !nonce(input.supervisorNonce)) || (input.initialOutputCapBytes !== undefined && (!Number.isSafeInteger(input.initialOutputCapBytes) || input.initialOutputCapBytes < 0 || input.initialOutputCapBytes > 8 * 1024 * 1024))) throw new JobSupervisorError('Invalid managed job launch.', 'Invalid'); }
function token(value: unknown): value is string { return typeof value === 'string' && /^[A-Za-z0-9_-]{40,}$/.test(value); }
function nonce(value: unknown): value is string { return token(value); }
function errorCode(value: unknown): value is JobSupervisorError['code'] { return typeof value === 'string' && ['Invalid', 'Unavailable', 'Unauthenticated', 'IdentityMismatch', 'CursorInvalid', 'CursorConflict', 'LimitExceeded', 'Corrupt'].includes(value); }
function tokenEqual(expected: string, supplied: unknown) { if (!token(supplied)) return false; const a = Buffer.from(expected); const b = Buffer.from(supplied); return a.length === b.length && timingSafeEqual(a, b); }
async function atomicPrivate(path: string, contents: string) {
  const temp = `${path}.${randomBytes(8).toString('hex')}.tmp`;
  await writeFile(temp, contents, { mode: 0o600 }); await chmod(temp, 0o600);
  const file = await open(temp, 'r'); try { await file.sync(); } finally { await file.close(); }
  await rename(temp, path); await chmod(path, 0o600);
  const directory = await open(dirname(path), 'r'); try { await directory.sync(); } finally { await directory.close(); }
}
async function ownerMarker(jobDirectory: string): Promise<OwnerMarker | undefined> {
  const path = join(jobDirectory, OWNER_MARKER);
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & 0o077) !== 0) return undefined;
    const parsed = JSON.parse(await readFile(path, 'utf8')) as OwnerMarker;
    return parsed.version === 2 && typeof parsed.jobId === 'string' && nonce(parsed.nonce) ? parsed : undefined;
  } catch { return undefined; }
}
