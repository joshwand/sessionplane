/**
 * Observe-only lifecycle and optional explicit-log capture for user processes.
 * This service deliberately has no child handles or signal path.
 */
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { DetachedJob, DetachedJobProvenance } from '@sessionplane/protocol';
import { JobRegistry, MAX_RETAINED_JOBS, type OutputUpdate } from './job-registry.js';
import { JobOutputStore, type OutputProjection } from './job-output-store.js';
import { processIdentity, type ProcessIdentity } from './job-supervisor.js';
import { JobResourceService, type CaptureReservation } from './job-resource-service.js';

const MAX_LOG_READ_BYTES = 64 * 1024;
const SOURCE_VERSION = 1;
export type IdentityResult = { kind: 'matched'; identity: ProcessIdentity; executable?: string; cwd?: string } | { kind: 'absent' | 'mismatched' | 'unavailable' };
type Source = { version: 1; owner?: { identity: string; pid: number; procStart: string }; log?: { path: string; roots: string[]; dev: number; ino: number; offset: number } };

export class AdoptedJobError extends Error {
  constructor(message: string, readonly code: 'Invalid' | 'IdentityMismatch' | 'Unavailable' | 'OutputUnavailable' | 'NotControllable' | 'LimitExceeded') { super(message); this.name = 'AdoptedJobError'; }
}
export interface AdoptRequest {
  jobId?: string; pid: number; procStart?: string; label?: string;
  provenance: DetachedJobProvenance; logPath?: string;
  /** Internal server-resolved roots; never accept roots from the RPC payload. */
  allowedLogRoots?: readonly string[];
}
export interface AdoptedJobsHooks {
  allowedLogRoots?: readonly string[];
  identity?: (pid: number, expectedStart?: string) => Promise<IdentityResult>;
  now?: () => Date;
  onUpdated?: (job: DetachedJob) => void;
  onOutput?: (jobId: string, projection: OutputProjection) => void;
  pollMs?: number;
  resources?: JobResourceService;
}

/** Durable source offsets resume tail capture after daemon restart. */
export class AdoptedJobs {
  private readonly roots: string[];
  private readonly identity: (pid: number, expectedStart?: string) => Promise<IdentityResult>;
  private readonly now: () => Date;
  private timer: ReturnType<typeof setInterval> | undefined;
  private polling = false;
  private pollInFlight: Promise<void> | undefined;
  private readonly activities = new Set<Promise<unknown>>();
  private readonly retiring = new Set<string>();
  private pendingAdoptions = 0;
  private disposed = false;

  constructor(readonly stateDir: string, readonly registry: JobRegistry, readonly output: JobOutputStore, private readonly hooks: AdoptedJobsHooks = {}) {
    this.roots = (hooks.allowedLogRoots ?? []).map((root) => resolve(root));
    this.identity = hooks.identity ?? inspectSameUser;
    this.now = hooks.now ?? (() => new Date());
  }
  setResources(resources: JobResourceService | undefined): void { if (resources === undefined) delete this.hooks.resources; else this.hooks.resources = resources; }
  /** Polls to the final bounded tail without signalling the observed process. */
  async terminalDrainState(jobId: string): Promise<{ drained: boolean; terminalAt?: string }> {
    if (this.disposed) return { drained: false };
    await this.poll(); const job = this.registry.get(jobId);
    if (!job || !terminal(job.state) || job.stale?.reason === 'store-error') return { drained: false };
    try { const proof = await this.output.maintainOwner(jobId); return { drained: true, ...(proof.terminalAt === undefined ? {} : { terminalAt: proof.terminalAt }) }; }
    catch { return { drained: false }; }
  }
  async start(): Promise<void> {
    this.assertOpen(); await this.poll();
    const ms = this.hooks.pollMs ?? 1_000;
    if (!Number.isSafeInteger(ms) || ms < 50) throw new AdoptedJobError('Invalid observed-job polling interval.', 'Invalid');
    this.timer = setInterval(() => void this.poll().catch(() => undefined), ms); this.timer.unref?.();
  }
  async dispose(): Promise<void> { this.disposed = true; if (this.timer) clearInterval(this.timer); this.timer = undefined; await Promise.allSettled([...this.activities]); }
  /** Fences future tail capture. It never signals the user-owned process. */
  async quiesceJob(jobId: string): Promise<void> { this.retiring.add(jobId); await this.pollInFlight; }
  adopt(request: AdoptRequest): Promise<DetachedJob> {
    this.assertOpen();
    if (this.registry.list().jobs.length + this.pendingAdoptions >= MAX_RETAINED_JOBS) return Promise.reject(new AdoptedJobError('Detached job retention limit reached.', 'LimitExceeded'));
    this.pendingAdoptions++;
    const pending = this.adoptNow(request).finally(() => { this.pendingAdoptions--; });
    return this.track(pending);
  }
  private async adoptNow(request: AdoptRequest): Promise<DetachedJob> {
    if (!Number.isInteger(request.pid) || request.pid < 1 || !request.provenance) throw new AdoptedJobError('Invalid adoption request.', 'Invalid');
    const inspected = await this.identity(request.pid, request.procStart);
    if (inspected.kind === 'mismatched') throw new AdoptedJobError('Process identity no longer matches.', 'IdentityMismatch');
    if (inspected.kind !== 'matched') throw new AdoptedJobError('Process identity is unavailable.', 'Unavailable');
    let source: Source | undefined;
    const roots = request.allowedLogRoots === undefined ? this.roots : request.allowedLogRoots.map((root) => resolve(root));
    if (request.logPath !== undefined) source = { version: SOURCE_VERSION, log: await tailSource(request.logPath, roots) };
    this.assertOpen();
    if (this.hooks.resources === undefined) throw new AdoptedJobError('Output resource admission is unavailable.', 'Unavailable');
    const capture: CaptureReservation = await this.hooks.resources.reserveCapture({ kind: 'observed', logs: source !== undefined, ...(request.jobId ? { jobId: request.jobId } : {}) });
    let created: DetachedJob;
    try { created = await this.registry.create({ jobId: capture.jobId, kind: 'adopted-process', ownership: 'observed', label: request.label?.trim() || `Process ${request.pid}`, ...(inspected.executable ? { command: { executable: inspected.executable, args: [], display: inspected.executable } } : {}), ...(inspected.cwd ? { cwd: inspected.cwd } : {}), provenance: request.provenance, process: inspected.identity, state: 'running', adoption: { adoptedAt: this.now().toISOString(), suppliedPid: request.pid, verifiedProcStart: inspected.identity.procStart, userConfirmed: true } }); }
    catch (error) { await capture.rollbackProvablyNotStarted().catch(() => undefined); throw error; }
    // A durable output cap is an owner effect.  Once it can exist, retain the
    // grant on every later failure for startup reconciliation.
    capture.markEffectBoundary();
    try { await this.output.maintainOwner(capture.jobId, capture.grant.bytes); }
    catch (error) {
      await this.registry.recordLifecycle(created.jobId, { state: 'unknown', stale: { since: this.now().toISOString(), reason: 'store-error' } }).catch(() => undefined);
      throw error;
    }
    source = { version: SOURCE_VERSION, ...(source?.log === undefined ? {} : { log: source.log }), owner: { identity: capture.identity, pid: inspected.identity.pid, procStart: inspected.identity.procStart } };
    if (source) try { await this.writeSource(created.jobId, source); }
    catch (error) {
      // Metadata is already durable, so make the incomplete log attachment
      // explicit rather than leaving an apparently successful live adoption.
      await this.registry.recordLifecycle(created.jobId, { state: 'unknown', stale: { since: this.now().toISOString(), reason: 'store-error' } });
      throw error;
    }
    this.assertOpen(); this.emit(created); return created;
  }
  get(jobId: string): DetachedJob | undefined { return this.registry.get(jobId); }
  list() { return this.registry.list(); }
  async stop(jobId: string): Promise<never> {
    const job = this.registry.get(jobId);
    if (job?.ownership === 'observed') throw new AdoptedJobError('Observed processes cannot be stopped by SessionPlane.', 'NotControllable');
    throw new AdoptedJobError('Detached job is unavailable.', 'Unavailable');
  }
  async poll(): Promise<void> {
    if (this.disposed || this.polling) return this.pollInFlight;
    this.polling = true; this.pollInFlight = this.track((async () => { try { for (const job of this.registry.list().jobs) if (job.ownership === 'observed' && !terminal(job.state) && !this.retiring.has(job.jobId)) await this.pollOne(job); } finally { this.polling = false; this.pollInFlight = undefined; } })());
    return this.pollInFlight;
  }
  private async pollOne(job: DetachedJob): Promise<void> {
    if (!job.process) return;
    const status = await this.identity(job.process.pid, job.process.procStart);
    if (status.kind === 'matched') {
      if (job.state !== 'running') this.emit(await this.registry.recordLifecycle(job.jobId, { state: 'running', process: status.identity }));
      await this.capture(job.jobId);
    } else {
      const hasLog = await this.readSource(job.jobId).then((source) => source?.log !== undefined, () => false);
      // A just-exited process may have flushed its final bytes between the
      // preceding poll and absence detection. Capture that bounded tail only
      // when absence, rather than PID reuse, proves the process is gone.
      if (status.kind === 'absent' && hasLog) await this.capture(job.jobId);
      const state = status.kind === 'unavailable' ? 'unknown' : 'lost';
      if (job.state !== state) this.emit(await this.registry.recordLifecycle(job.jobId, { state, stale: { since: this.now().toISOString(), reason: 'process-unverified' } }));
      if (state === 'lost' && hasLog) try { await this.output.setTerminal(job.jobId, this.now().toISOString()); }
      catch {
        const current = this.registry.get(job.jobId);
        if (current?.state === 'lost') this.emit(await this.registry.recordLifecycle(job.jobId, { state: 'lost', stale: { since: this.now().toISOString(), reason: 'store-error' } }));
      }
    }
  }
  private async capture(jobId: string): Promise<void> {
    try {
      const source = await this.readSource(jobId); if (!source?.log) return;
      const { bytes, next } = await readTail(source.log, source.log.roots);
      if (bytes.length) await this.output.append(jobId, 'stdout', bytes, this.now().toISOString());
      if (next.offset !== source.log.offset) await this.writeSource(jobId, { version: SOURCE_VERSION, ...(source.owner === undefined ? {} : { owner: source.owner }), log: next });
      const job = this.registry.get(jobId)!; const projection = await this.output.projection(jobId, job.provenance.sessionId);
      const output: OutputUpdate = { startCursor: projection.startCursor, endCursor: projection.endCursor, retainedBytes: projection.retainedBytes, unreadBytes: projection.unreadBytes, ...(projection.lastOutputAt ? { lastOutputAt: projection.lastOutputAt } : {}) };
      if (JSON.stringify(job.output) !== JSON.stringify(output)) this.emit(await this.registry.recordOutput(jobId, output));
      const refreshed = this.registry.get(jobId);
      if (refreshed?.stale?.reason === 'store-error') this.emit(await this.registry.recordLifecycle(jobId, { state: refreshed.state }));
      this.hooks.onOutput?.(jobId, projection);
    } catch {
      const job = this.registry.get(jobId); if (job && job.stale?.reason !== 'store-error') this.emit(await this.registry.recordLifecycle(jobId, { state: job.state, stale: { since: this.now().toISOString(), reason: 'store-error' } }));
    }
  }
  private sourcePath(jobId: string) { return join(this.stateDir, 'jobs', jobId, 'observed-source.json'); }
  private async readSource(jobId: string): Promise<Source | undefined> {
    const path = this.sourcePath(jobId); try { const stat = await lstat(path); if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 8_192) throw new AdoptedJobError('Observed log source is unsafe.', 'OutputUnavailable'); let raw: unknown; try { raw = JSON.parse(await readFile(path, 'utf8')); } catch { throw new AdoptedJobError('Observed log source is invalid.', 'OutputUnavailable'); } const source = raw as Source; if (!source || typeof source !== 'object' || source.version !== SOURCE_VERSION || (source.owner !== undefined && (typeof source.owner.identity !== 'string' || !source.owner.identity.startsWith('observed:') || !Number.isInteger(source.owner.pid) || source.owner.pid < 1 || typeof source.owner.procStart !== 'string' || !source.owner.procStart)) || (source.log !== undefined && (!Array.isArray(source.log.roots) || !source.log.roots.every((root) => typeof root === 'string') || typeof source.log.path !== 'string' || !Number.isSafeInteger(source.log.dev) || !Number.isSafeInteger(source.log.ino) || !Number.isSafeInteger(source.log.offset) || source.log.offset < 0))) throw new AdoptedJobError('Observed log source is invalid.', 'OutputUnavailable'); return source; } catch (error: any) { if (error?.code === 'ENOENT') return undefined; throw error; }
  }
  private async writeSource(jobId: string, source: Source): Promise<void> { const path = this.sourcePath(jobId); await mkdir(dirname(path), { recursive: true, mode: 0o700 }); const dir = await lstat(dirname(path)); if (!dir.isDirectory() || dir.isSymbolicLink()) throw new AdoptedJobError('Observed source directory is unsafe.', 'OutputUnavailable'); await atomic(path, JSON.stringify(source)); }
  private emit(job: DetachedJob) { this.hooks.onUpdated?.(job); }
  private assertOpen() { if (this.disposed) throw new AdoptedJobError('Observed job service is closed.', 'Unavailable'); }
  private track<T>(promise: Promise<T>): Promise<T> { this.activities.add(promise); void promise.then(() => this.activities.delete(promise), () => this.activities.delete(promise)); return promise; }
}

async function tailSource(path: string, roots: readonly string[]): Promise<NonNullable<Source['log']>> { const allowed = await canonicalRoots(roots); const real = await allowedRealpath(path, allowed); const stat = await lstat(real); if (!stat.isFile() || stat.isSymbolicLink()) throw new AdoptedJobError('Adopted log must be a regular file.', 'OutputUnavailable'); let handle: Awaited<ReturnType<typeof open>> | undefined; try { handle = await open(real, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW); const opened = await handle.stat(); if (!opened.isFile() || Number(opened.dev) !== Number(stat.dev) || Number(opened.ino) !== Number(stat.ino)) throw new AdoptedJobError('Adopted log was replaced.', 'OutputUnavailable'); } catch (error) { if (error instanceof AdoptedJobError) throw error; throw new AdoptedJobError('Adopted log is unreadable.', 'OutputUnavailable'); } finally { await handle?.close(); } return { path: real, roots: allowed, dev: Number(stat.dev), ino: Number(stat.ino), offset: stat.size }; }
async function readTail(source: NonNullable<Source['log']>, roots: readonly string[]) {
  const real = await allowedRealpath(source.path, await canonicalRoots(roots)); const before = await lstat(real);
  if (!before.isFile() || before.isSymbolicLink() || Number(before.dev) !== source.dev || Number(before.ino) !== source.ino) throw new AdoptedJobError('Adopted log was replaced.', 'OutputUnavailable');
  const handle = await open(real, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW); try { const stat = await handle.stat(); if (!stat.isFile() || Number(stat.dev) !== source.dev || Number(stat.ino) !== source.ino) throw new AdoptedJobError('Adopted log was replaced.', 'OutputUnavailable'); const offset = Math.min(source.offset, stat.size); const requested = Math.min(MAX_LOG_READ_BYTES, stat.size - offset); const bytes = Buffer.alloc(requested); const read = requested ? await handle.read(bytes, 0, requested, offset) : { bytesRead: 0 }; return { bytes: bytes.subarray(0, read.bytesRead), next: { ...source, offset: offset + read.bytesRead } }; } finally { await handle.close(); }
}
async function allowedRealpath(path: string, roots: readonly string[]) { if (!roots.length || typeof path !== 'string' || !path) throw new AdoptedJobError('No allowed root is configured for adopted logs.', 'OutputUnavailable'); let real: string; try { real = await realpath(path); } catch { throw new AdoptedJobError('Adopted log is unavailable.', 'OutputUnavailable'); } if (!roots.some((root) => { const rel = relative(root, real); return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`)); })) throw new AdoptedJobError('Adopted log is outside allowed roots.', 'OutputUnavailable'); return real; }
async function canonicalRoots(roots: readonly string[]) { if (!roots.length) throw new AdoptedJobError('No allowed root is configured for adopted logs.', 'OutputUnavailable'); try { return await Promise.all(roots.map((root) => realpath(root))); } catch { throw new AdoptedJobError('An allowed root is unavailable.', 'OutputUnavailable'); } }
async function atomic(path: string, text: string) { const temp = `${path}.${randomUUID()}.tmp`; try { await writeFile(temp, text, { mode: 0o600 }); await rename(temp, path); } catch (error) { await unlink(temp).catch(() => undefined); throw error; } }
function terminal(state: DetachedJob['state']) { return state === 'exited' || state === 'failed' || state === 'stopped' || state === 'lost'; }
async function inspectSameUser(pid: number, expectedStart?: string): Promise<IdentityResult> {
  try { process.kill(pid, 0); } catch (error: any) { return error?.code === 'ESRCH' ? { kind: 'absent' } : { kind: 'unavailable' }; }
  let identity: ProcessIdentity | undefined;
  try { identity = await processIdentity(pid); } catch { return { kind: 'unavailable' }; }
  if (!identity) return { kind: 'unavailable' }; if (expectedStart !== undefined && expectedStart !== identity.procStart) return { kind: 'mismatched' };
  if (typeof process.getuid !== 'function') return { kind: 'unavailable' };
  let info: { uid?: number; executable?: string } | undefined;
  try { info = await new Promise<{ uid?: number; executable?: string } | undefined>((done) => execFile('ps', ['-p', String(pid), '-o', 'uid=', '-o', 'comm='], { env: { ...process.env, TZ: 'UTC' } }, (error, stdout) => { if (error) return done(undefined); const match = /^\s*(\d+)\s+(.*?)\s*$/s.exec(stdout); done(match ? { uid: Number(match[1]), ...(match[2] ? { executable: match[2] } : {}) } : undefined); })); }
  catch { return { kind: 'unavailable' }; }
  let after: ProcessIdentity | undefined;
  try { after = await processIdentity(pid); } catch { return { kind: 'unavailable' }; }
  if (!info || !after) return { kind: 'unavailable' }; if (after.procStart !== identity.procStart) return { kind: 'mismatched' }; if (info.uid !== process.getuid()) return { kind: 'mismatched' }; return { kind: 'matched', identity: after, ...(info.executable ? { executable: info.executable } : {}) };
}
