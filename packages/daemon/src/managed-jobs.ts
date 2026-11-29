/**
 * Runtime orchestration for daemon-owned detached jobs.  Persistence stays in
 * JobRegistry and output stays in the per-job supervisor; this layer joins the
 * two without ever treating a stored PID as signal authority.
 */
import { access, lstat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join, resolve } from 'node:path';
import type { DetachedJob, DetachedJobKind, DetachedJobProvenance, TaskRef } from '@sessionplane/protocol';
import { JobRegistry, JobRegistryError, type CreateJobInput, type OutputUpdate } from './job-registry.js';
import { JobSupervisorConnection, JobSupervisorError, launchSupervisor, verifyProcessIdentity, type ProcessIdentity, type SupervisorLaunch, type SupervisorStatus } from './job-supervisor.js';
import type { OutputProjection } from './job-output-store.js';
import { JobResourceService, type CaptureReservation } from './job-resource-service.js';

export const MAX_MANAGED_JOBS = 16;
export const MAX_RETAINED_JOBS = 32;
export const MAX_CONCURRENT_MANAGED_LAUNCHES = 4;

export class ManagedJobError extends Error {
  constructor(message: string, readonly code: 'Invalid' | 'LimitExceeded' | 'NotFound' | 'NotControllable' | 'IdentityMismatch' | 'Unavailable') { super(message); this.name = 'ManagedJobError'; }
}

export interface ManagedJobSpawn {
  jobId?: string;
  kind: Extract<DetachedJobKind, 'shell' | 'watcher'>;
  label?: string;
  command: { executable: string; args?: string[]; shell?: boolean };
  cwd: string;
  env?: Record<string, string>;
  provenance: DetachedJobProvenance;
  deliverOnExit?: boolean;
}
export interface ManagedJobHooks {
  /** Must prove task provenance belongs to the supplied root session. */
  validateProvenance?: (provenance: DetachedJobProvenance) => boolean | Promise<boolean>;
  onUpdated?: (job: DetachedJob) => void;
  onOutput?: (jobId: string, projection: OutputProjection) => void;
  now?: () => Date;
  pollMs?: number;
  launch?: (input: SupervisorLaunch & { supervisorNonce?: string; initialOutputCapBytes?: number }) => Promise<JobSupervisorConnection>;
  reconnect?: (descriptorPath: string) => Promise<JobSupervisorConnection>;
  supervisorScript: string;
  resources?: JobResourceService;
}

type Live = { connection: JobSupervisorConnection; status?: SupervisorStatus; projection?: OutputProjection; controllable?: boolean };

export class ManagedJobs {
  /** Pass this exact set to JobOutputStore.excludeJobIds before it loads. */
  readonly supervisorOwnedOutput = new Set<string>();
  private readonly live = new Map<string, Live>();
  private readonly launch = new Map<string, Promise<void>>();
  /** Reservations awaiting registry.create; they are not yet visible in list(). */
  private pendingCreates = 0;
  private readonly stopping = new Map<string, { force: boolean; promise: Promise<DetachedJob> }>();
  private pollTimer: ReturnType<typeof setInterval> | undefined;
  private disposed = false;
  private polling = false;
  private pollCompletion: Promise<void> | undefined;
  private readonly writes = new Map<string, Promise<void>>();
  private readonly epochs = new Map<string, number>();
  private readonly spawnTasks = new Set<Promise<DetachedJob>>();
  /** Retirement owns terminal output cleanup after this fence is raised. */
  private readonly retiring = new Set<string>();

  constructor(readonly vsagentDir: string, readonly registry: JobRegistry, private readonly hooks: ManagedJobHooks) {
    if (!hooks.supervisorScript) throw new ManagedJobError('A supervisor script is required.', 'Invalid');
  }
  setResources(resources: JobResourceService | undefined): void { if (resources === undefined) delete this.hooks.resources; else this.hooks.resources = resources; }
  async quiesceJob(jobId: string): Promise<void> {
    this.retiring.add(jobId);
    await this.pollCompletion;
    await this.writes.get(jobId);
  }

  /** Reconnect all supervisor-owned records and begin bounded status polling. */
  async start(): Promise<void> {
    this.assertOpen();
    for (const job of this.registry.list().jobs) {
      if (job.ownership !== 'managed') continue;
      const descriptor = join(this.vsagentDir, 'jobs', job.jobId, 'supervisor.json');
      const marker = join(this.vsagentDir, 'jobs', job.jobId, 'supervisor-owner.json');
      if (!await regularFile(marker)) continue; // pre-supervisor/legacy records remain readable.
      this.supervisorOwnedOutput.add(job.jobId);
      if (terminal(job.state)) continue;
      try { this.live.set(job.jobId, { connection: await (this.hooks.reconnect ?? JobSupervisorConnection.fromDescriptor)(descriptor) }); }
      catch (error) { await this.reconcileUnavailable(job, error); }
    }
    await this.poll();
    const interval = this.hooks.pollMs ?? 1_000;
    if (!Number.isSafeInteger(interval) || interval < 50) throw new ManagedJobError('Invalid managed job polling interval.', 'Invalid');
    this.pollTimer = setInterval(() => void this.poll().catch(() => undefined), interval); this.pollTimer.unref?.();
  }

  async dispose(): Promise<void> {
    this.disposed = true; if (this.pollTimer) clearInterval(this.pollTimer); this.pollTimer = undefined;
    await Promise.allSettled([...this.spawnTasks, ...this.launch.values(), ...[...this.stopping.values()].map((entry) => entry.promise), ...(this.pollCompletion ? [this.pollCompletion] : [])]);
  }

  spawn(input: ManagedJobSpawn): Promise<DetachedJob> {
    const task = this.spawnNow(input); this.spawnTasks.add(task); void task.then(() => this.spawnTasks.delete(task), () => this.spawnTasks.delete(task)); return task;
  }
  private async spawnNow(input: ManagedJobSpawn): Promise<DetachedJob> {
    this.assertOpen();
    const safe = await this.validateSpawn(input); // all untrusted input before metadata/output/process side effects.
    this.assertOpen();
    const jobs = this.registry.list().jobs;
    if (jobs.length + this.pendingCreates >= MAX_RETAINED_JOBS) throw new ManagedJobError('Detached job retention limit reached.', 'LimitExceeded');
    if (jobs.filter((job) => job.ownership === 'managed' && potentiallyLive(job.state)).length + this.pendingCreates >= MAX_MANAGED_JOBS) throw new ManagedJobError('Active managed-job limit reached.', 'LimitExceeded');
    if (this.launch.size + this.pendingCreates >= MAX_CONCURRENT_MANAGED_LAUNCHES) throw new ManagedJobError('Concurrent managed-job launch limit reached.', 'LimitExceeded');
    this.pendingCreates++; let ownsReservation = true; let capture: CaptureReservation | undefined;
    try {
      if (this.hooks.resources === undefined) throw new ManagedJobError('Output resource admission is unavailable.', 'Unavailable');
      capture = await this.hooks.resources.reserveCapture({ kind: 'managed', logs: true, ...(safe.jobId === undefined ? {} : { jobId: safe.jobId }) });
      const created = await this.registry.create({ jobId: capture.jobId, kind: safe.kind, ownership: 'managed', label: safe.label, command: safe.command, cwd: safe.cwd, provenance: safe.provenance, ...(safe.deliverOnExit ? { deliverOnExit: true } : {}), state: 'starting' });
      this.pendingCreates--; ownsReservation = false;
      this.supervisorOwnedOutput.add(created.jobId); // reserve before launch; daemon output store must never open this disk.
      capture.markEffectBoundary(); const transition = this.launchOne(created, safe, capture); this.launch.set(created.jobId, transition);
      try { await transition; } finally { this.launch.delete(created.jobId); }
      return this.get(created.jobId)!;
    } catch (error) { if (capture?.effectBoundary === 'before-effect') await capture.rollbackProvablyNotStarted().catch(() => undefined); throw error; }
    finally { if (ownsReservation) this.pendingCreates--; }
  }

  get(jobId: string): DetachedJob | undefined { const job = this.registry.get(jobId); return job && this.decorate(job); }
  list(): { jobs: DetachedJob[]; snapshotRevision: string } { const listed = this.registry.list(); return { ...listed, jobs: listed.jobs.map((job) => this.decorate(job)) }; }
  /** Unknown is potentially live: daemon retirement must remain conservative. */
  get hasLiveWork(): boolean { return this.pendingCreates > 0 || this.registry.list().jobs.some((job) => job.ownership === 'managed' && potentiallyLive(job.state)); }
  get hasRunningWork(): boolean { return this.pendingCreates > 0 || this.registry.list().jobs.some((job) => job.ownership === 'managed' && (job.state === 'starting' || job.state === 'running' || job.state === 'stopping' || job.state === 'unknown')); }

  async stop(jobId: string, options: { expectedProcStart?: string; force?: boolean } = {}): Promise<DetachedJob> {
    this.assertOpen();
    const current = this.registry.get(jobId); if (!current) throw new ManagedJobError('Detached job not found.', 'NotFound');
    // Observed processes never acquire signal authority.  This guard belongs
    // before the terminal/idempotency path in stopOne(), so a retained exited
    // adopted record cannot be used to make `jobs.stop` look accepted.
    if (current.ownership === 'observed') throw new ManagedJobError('Observed jobs cannot be stopped.', 'NotControllable');
    if (options.expectedProcStart !== undefined && current.process?.procStart !== options.expectedProcStart) throw new ManagedJobError('Managed job process identity changed.', 'IdentityMismatch');
    const existing = this.stopping.get(jobId); if (existing) { if (options.force && !existing.force) throw new ManagedJobError('A graceful stop is already pending.', 'Invalid'); return existing.promise; }
    const promise = this.stopOne(jobId, options); this.stopping.set(jobId, { force: options.force === true, promise });
    try { return await promise; } finally { this.stopping.delete(jobId); }
  }

  async poll(): Promise<void> {
    if (this.disposed || this.polling) return;
    this.polling = true;
    let done!: () => void; this.pollCompletion = new Promise<void>((resolve) => { done = resolve; });
    try {
      for (const job of this.registry.list().jobs) if (job.ownership === 'managed' && !this.retiring.has(job.jobId) && !terminal(job.state) && !this.live.has(job.jobId) && await regularFile(join(this.vsagentDir, 'jobs', job.jobId, 'supervisor-owner.json'))) {
        this.supervisorOwnedOutput.add(job.jobId); try { this.live.set(job.jobId, { connection: await (this.hooks.reconnect ?? JobSupervisorConnection.fromDescriptor)(join(this.vsagentDir, 'jobs', job.jobId, 'supervisor.json')) }); } catch (error) { await this.reconcileUnavailable(job, error); }
      }
      await Promise.all([...this.live.keys()].filter((id) => !this.retiring.has(id)).map((id) => this.pollOne(id)));
    }
    finally { this.polling = false; done(); this.pollCompletion = undefined; }
  }

  private async launchOne(created: DetachedJob, input: ValidSpawn, capture?: CaptureReservation): Promise<void> {
    try {
      const reservation = capture === undefined ? {} : { supervisorNonce: capture.identity.slice('managed:'.length), initialOutputCapBytes: capture.grant.bytes };
      const connection = await (this.hooks.launch ?? launchSupervisor)({ jobId: created.jobId, jobDirectory: join(this.vsagentDir, 'jobs', created.jobId), executable: input.launchExecutable, args: input.launchArgs, cwd: input.cwd, environment: input.env, supervisorScript: this.hooks.supervisorScript, ...reservation } as SupervisorLaunch & { supervisorNonce?: string; initialOutputCapBytes?: number });
      this.live.set(created.jobId, { connection });
      await this.pollOne(created.jobId);
    } catch (error) {
      const job = await this.registry.recordLifecycle(created.jobId, { state: 'unknown', stale: { since: this.now(), reason: 'daemon-disconnected' } });
      this.emit(job);
    }
  }
  private async stopOne(jobId: string, options: { expectedProcStart?: string; force?: boolean }): Promise<DetachedJob> {
    const job = this.registry.get(jobId); if (!job) throw new ManagedJobError('Detached job not found.', 'NotFound');
    if (terminal(job.state)) return this.decorate(job);
    const live = this.live.get(jobId); if (!live || !live.controllable) throw new ManagedJobError('Managed job control is unavailable.', 'NotControllable');
    if (job.state !== 'starting' && job.state !== 'running' && job.state !== 'stopping' && job.state !== 'unknown') throw new ManagedJobError('Managed job is not active.', 'NotControllable');
    if (options.expectedProcStart !== undefined && job.process?.procStart !== options.expectedProcStart) throw new ManagedJobError('Managed job process identity changed.', 'IdentityMismatch');
    this.epochs.set(jobId, (this.epochs.get(jobId) ?? 0) + 1);
    try { live.status = await live.connection.stop({ force: options.force === true }); await this.applyStatus(jobId, live.status); return this.get(jobId)!; }
    catch (error) { if (error instanceof JobSupervisorError && error.code === 'IdentityMismatch') throw new ManagedJobError(error.message, 'IdentityMismatch'); throw new ManagedJobError('Managed job control is unavailable.', 'Unavailable'); }
  }
  private async pollOne(jobId: string): Promise<void> {
    if (this.retiring.has(jobId)) return;
    const live = this.live.get(jobId); const job = this.registry.get(jobId); if (!live || !job) return;
    const epoch = this.epochs.get(jobId) ?? 0;
    try {
      const status = await live.connection.status();
      const controllable = !!status.child && (status.state === 'starting' || status.state === 'running' || status.state === 'stopping' || status.state === 'unknown') && await verifyProcessIdentity(status.child) === 'matched';
      if ((this.epochs.get(jobId) ?? 0) === epoch) { live.status = status; live.controllable = controllable; await this.applyStatus(jobId, status, epoch); }
    } catch (error) { await this.reconcileUnavailable(job, error, epoch); }
    // Output transport is intentionally independent from lifecycle control:
    // retain the last durable projection and a verified stop handle if a
    // supervisor output endpoint is temporarily unavailable.
    try { const projection = await live.connection.projection(jobId, job.provenance.sessionId); live.projection = projection; await this.applyProjection(jobId, projection); }
    catch { await this.markOutputUnavailable(jobId, epoch); }
  }
  private async applyStatus(jobId: string, status: SupervisorStatus, epoch?: number): Promise<void> {
    return this.serial(jobId, () => this.applyStatusNow(jobId, status, epoch));
  }
  private async applyStatusNow(jobId: string, status: SupervisorStatus, epoch?: number): Promise<void> {
    if (epoch !== undefined && (this.epochs.get(jobId) ?? 0) !== epoch) return;
    const current = this.registry.get(jobId); if (!current) return;
    const state = status.state === 'lost' ? 'lost' : status.state;
    const process = status.child;
    // Do not churn audit records merely because the process identity probe time changed.
    if (current.state === state && sameIdentity(current.process, process) && JSON.stringify(current.exit) === JSON.stringify(status.exit)) return;
    const updated = await this.registry.recordLifecycle(jobId, { state, ...(process ? { process } : {}), ...(status.exit ? { exit: status.exit } : {}), ...(state === 'lost' ? { stale: { since: this.now(), reason: 'process-unverified' as const } } : {}) });
    this.emit(updated);
  }
  private async applyProjection(jobId: string, projection: OutputProjection): Promise<void> {
    return this.serial(jobId, () => this.applyProjectionNow(jobId, projection));
  }
  private async applyProjectionNow(jobId: string, projection: OutputProjection): Promise<void> {
    const current = this.registry.get(jobId); if (!current) return;
    const output: OutputUpdate = { startCursor: projection.startCursor, endCursor: projection.endCursor, retainedBytes: projection.retainedBytes, unreadBytes: projection.unreadBytes, ...(projection.removedUnreadBytes > 0 ? { truncatedBeforeCursor: projection.startCursor } : {}), ...(projection.lastOutputAt ? { lastOutputAt: projection.lastOutputAt } : {}) };
    if (JSON.stringify(current.output) !== JSON.stringify(output)) this.emit(await this.registry.recordOutput(jobId, output));
    const refreshed = this.registry.get(jobId);
    if (refreshed?.stale?.reason === 'store-error') this.emit(await this.registry.recordLifecycle(jobId, { state: refreshed.state }));
    this.hooks.onOutput?.(jobId, projection);
  }
  private async reconcileUnavailable(job: DetachedJob, error: unknown, epoch?: number): Promise<void> {
    return this.serial(job.jobId, () => this.reconcileUnavailableNow(job, error, epoch));
  }
  private async reconcileUnavailableNow(job: DetachedJob, error: unknown, epoch?: number): Promise<void> {
    // The supervisor API distinguishes positive absence/mismatch from a
    // temporary unavailable transport. Until that sibling lands, only an
    // explicit identity mismatch is positive evidence of loss.
    const lost = error instanceof JobSupervisorError && error.code === 'IdentityMismatch';
    if (epoch !== undefined && (this.epochs.get(job.jobId) ?? 0) !== epoch) return;
    const current = this.registry.get(job.jobId); if (!current || terminal(current.state)) return;
    const target = lost ? 'lost' : 'unknown';
    const live = this.live.get(job.jobId); if (live) live.controllable = false;
    this.live.delete(job.jobId); // retry descriptor identity on the next poll; never trust a dead connection forever.
    if (current.state !== target || current.stale?.reason !== (lost ? 'process-unverified' : 'daemon-disconnected')) this.emit(await this.registry.recordLifecycle(job.jobId, { state: target, stale: { since: this.now(), reason: lost ? 'process-unverified' : 'daemon-disconnected' } }));
  }
  private async markOutputUnavailable(jobId: string, epoch?: number): Promise<void> {
    return this.serial(jobId, () => this.markOutputUnavailableNow(jobId, epoch));
  }
  private async markOutputUnavailableNow(jobId: string, epoch?: number): Promise<void> {
    if (epoch !== undefined && (this.epochs.get(jobId) ?? 0) !== epoch) return;
    const job = this.registry.get(jobId); if (!job || job.stale?.reason === 'store-error') return;
    this.emit(await this.registry.recordLifecycle(jobId, { state: job.state, stale: { since: this.now(), reason: 'store-error' } }));
  }
  private decorate(job: DetachedJob): DetachedJob {
    const live = this.live.get(job.jobId);
    const status = live?.status;
    const canStop = job.ownership === 'managed' && !terminal(job.state) && live?.controllable === true;
    return { ...job, control: { canStop, canOpenTerminal: false } };
  }
  private emit(job: DetachedJob) { this.hooks.onUpdated?.(this.decorate(job)); }
  private serial<T>(jobId: string, work: () => Promise<T>): Promise<T> {
    const prior = this.writes.get(jobId) ?? Promise.resolve();
    const result = prior.then(work, work);
    const fence = result.then(() => undefined, () => undefined); this.writes.set(jobId, fence);
    void fence.finally(() => { if (this.writes.get(jobId) === fence) this.writes.delete(jobId); });
    return result;
  }
  private now() { return (this.hooks.now ?? (() => new Date()))().toISOString(); }
  private assertOpen() { if (this.disposed) throw new ManagedJobError('Managed jobs are disposed.', 'Unavailable'); }
  private async validateSpawn(input: ManagedJobSpawn): Promise<ValidSpawn> {
    if (!input || (input.kind !== 'shell' && input.kind !== 'watcher') || !input.command || typeof input.cwd !== 'string' || !input.cwd || input.cwd.length > 4096 || !validProvenance(input.provenance) || (input.deliverOnExit !== undefined && typeof input.deliverOnExit !== 'boolean') || (input.deliverOnExit === true && !input.provenance.sessionId)) throw new ManagedJobError('Invalid managed job spawn.', 'Invalid');
    const executable = input.command.executable; const args = input.command.args ?? [];
    if (typeof executable !== 'string' || !executable || executable.length > 4096 || executable.includes('\0') || !Array.isArray(args) || args.length > 256 || args.some((arg) => typeof arg !== 'string' || arg.length > 8192 || arg.includes('\0')) || (input.command.shell !== undefined && typeof input.command.shell !== 'boolean')) throw new ManagedJobError('Invalid managed job command.', 'Invalid');
    const cwd = resolve(input.cwd); if (input.cwd.includes('\0') || cwd !== input.cwd || !(await directory(cwd))) throw new ManagedJobError('Managed job cwd must be an existing absolute directory.', 'Invalid');
    const env = input.env ?? {}; if (!plainEnv(env)) throw new ManagedJobError('Invalid managed job environment.', 'Invalid');
    const resolvedExecutable = await resolveExecutable(executable, cwd, env.PATH); if (!resolvedExecutable) throw new ManagedJobError('Managed job executable is unavailable.', 'Invalid');
    if (this.hooks.validateProvenance && !await this.hooks.validateProvenance(input.provenance)) throw new ManagedJobError('Managed job provenance is not canonical.', 'Invalid');
    const label = input.label ?? executable; if (typeof label !== 'string' || !label || label.length > 512) throw new ManagedJobError('Invalid managed job label.', 'Invalid');
    if (input.jobId !== undefined && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(input.jobId)) throw new ManagedJobError('Invalid managed job id.', 'Invalid');
    const command = { executable, args: [...args], display: display(executable, args) }; if (command.display.length > 16_384) throw new ManagedJobError('Managed job command display is too long.', 'Invalid');
    const shell = input.command.shell === true;
    const launchExecutable = shell ? '/bin/sh' : resolvedExecutable; const launchArgs = shell ? ['-lc', command.display] : [...args];
    const persisted = shell ? { executable: launchExecutable, args: [...launchArgs], display: display(launchExecutable, launchArgs) } : command;
    if (persisted.display.length > 16_384) throw new ManagedJobError('Managed job command display is too long.', 'Invalid');
    return { ...(input.jobId === undefined ? {} : { jobId: input.jobId }), kind: input.kind, label, cwd, executable, args: [...args], launchExecutable, launchArgs, env: { ...env }, provenance: structuredClone(input.provenance), ...(input.deliverOnExit ? { deliverOnExit: true } : {}), command: persisted };
  }
}
type ValidSpawn = { jobId?: string; kind: Extract<DetachedJobKind, 'shell' | 'watcher'>; label: string; cwd: string; executable: string; args: string[]; launchExecutable: string; launchArgs: string[]; env: Record<string, string>; provenance: DetachedJobProvenance; deliverOnExit?: boolean; command: NonNullable<CreateJobInput['command']> };
function terminal(state: DetachedJob['state']) { return state === 'exited' || state === 'failed' || state === 'stopped' || state === 'lost'; }
function potentiallyLive(state: DetachedJob['state']) { return !terminal(state); }
function sameIdentity(a: ProcessIdentity | undefined, b: ProcessIdentity | undefined) { return a?.pid === b?.pid && a?.procStart === b?.procStart; }
function safeReason(_error: unknown) { return 'Managed job supervisor launch could not be confirmed.'; }
function display(executable: string, args: string[]) { return [executable, ...args].map((part) => /^[A-Za-z0-9_./:-]+$/.test(part) ? part : `'${part.replaceAll("'", "'\"'\"'")}'`).join(' '); }
function plainEnv(value: Record<string, string>) { return !!value && !Array.isArray(value) && Object.entries(value).length <= 128 && JSON.stringify(value).length <= 64 * 1024 && Object.entries(value).every(([key, item]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && !key.startsWith('NODE_') && !key.startsWith('VSCODE_') && typeof item === 'string' && item.length <= 8192 && !item.includes('\0')); }
function validProvenance(value: unknown): value is DetachedJobProvenance {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const p = value as DetachedJobProvenance;
  if (p.createdBy !== 'agent' && p.createdBy !== 'user' && p.createdBy !== 'daemon-recovery') return false;
  if (![p.clientId, p.sessionId, p.turnId, p.provider].every((part) => part === undefined || (typeof part === 'string' && part.length > 0 && part.length <= 512))) return false;
  return p.task === undefined || (!!p.sessionId && p.task.rootSessionId === p.sessionId && typeof p.task.rootSessionId === 'string' && p.task.rootSessionId.length > 0 && p.task.rootSessionId.length <= 512 && typeof p.task.taskKey === 'string' && p.task.taskKey.length > 0 && p.task.taskKey.length <= 512);
}
async function regularFile(path: string) { try { const stat = await lstat(path); return stat.isFile() && !stat.isSymbolicLink(); } catch { return false; } }
async function directory(path: string) { try { return (await lstat(path)).isDirectory(); } catch { return false; } }
async function resolveExecutable(value: string, cwd: string, overridePath?: string): Promise<string | undefined> {
  const candidates = value.includes('/') ? [resolve(cwd, value)] : (overridePath ?? process.env.PATH ?? '').split(':').filter(Boolean).map((entry) => join(entry, value));
  for (const path of candidates) try { const stat = await lstat(path); if (stat.isFile() || stat.isSymbolicLink()) { await access(path, constants.X_OK); return path; } } catch { /* try next PATH entry */ }
  return undefined;
}
