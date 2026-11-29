// Durable metadata for detached process jobs. This owns no process handles,
// output bytes, readers, RPC handlers, or provider-store access.
import { appendFile, lstat, mkdir, opendir, open, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';

import type { DetachedJob, DetachedJobCompletion, DetachedJobKind, DetachedJobOwnership, DetachedJobProvenance, DetachedJobState, TaskRef } from '@sessionplane/protocol';

const STORE_VERSION = 1;
const MAX_RECORD_BYTES = 1_048_576;
const MAX_AUDIT_BYTES = 1_048_576;
export const MAX_RETAINED_JOBS = 32;
const jobIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/);
const text = (maximum: number) => z.string().min(1).max(maximum);
const taskRefSchema = z.object({ rootSessionId: text(512), taskKey: text(512) });
const provenanceSchema = z.object({ createdBy: z.enum(['agent', 'user', 'daemon-recovery']), clientId: text(512).optional(), sessionId: text(512).optional(), turnId: text(512).optional(), task: taskRefSchema.optional(), provider: text(256).optional() });
const commandSchema = z.object({ executable: text(4_096), args: z.array(z.string().max(8_192)).max(256), display: text(16_384) });
const processSchema = z.object({ pid: z.number().int().positive(), procStart: text(512), verifiedAt: text(128) });
const outputSchema = z.object({ startCursor: text(512), endCursor: text(512), retainedBytes: z.number().int().nonnegative(), truncatedBeforeCursor: text(512).optional(), unreadBytes: z.number().int().nonnegative(), unreadLines: z.number().int().nonnegative().optional(), lastOutputAt: text(128).optional() });
const samplingSchema = z.object({ mode: z.enum(['off', 'manual', 'periodic']), intervalMs: z.number().int().positive().optional(), targetSessionId: text(512).optional(), sampledCursor: text(512), lastSampledAt: text(128).optional(), lastSampleResult: z.enum(['ok', 'target-unavailable', 'truncated', 'error']).optional() });
const completionSchema = z.object({ state: z.enum(['pending', 'delivered', 'failed']), reason: z.string().max(4_096).optional(), deliveredAt: text(128).refine(validTime).optional() });
const stateSchema = z.enum(['starting', 'running', 'stopping', 'exited', 'failed', 'stopped', 'lost', 'unknown']);
const publicJobSchema = z.object({
  jobId: jobIdSchema, kind: z.enum(['shell', 'watcher', 'adopted-process']), ownership: z.enum(['managed', 'observed']), label: text(512), command: commandSchema.optional(), cwd: text(4_096).optional(), createdAt: text(128), updatedAt: text(128), startedAt: text(128).optional(), finishedAt: text(128).optional(), provenance: provenanceSchema, process: processSchema.optional(), state: stateSchema, exit: z.object({ code: z.number().int().optional(), signal: text(128).optional(), reason: z.string().max(4_096).optional() }).optional(), control: z.object({ canStop: z.boolean(), canOpenTerminal: z.boolean() }), output: outputSchema, sampling: samplingSchema, completion: completionSchema.optional(), stale: z.object({ since: text(128), reason: z.enum(['daemon-disconnected', 'process-unverified', 'store-error']) }).optional(), revision: z.string().regex(/^\d+$/),
});
const adoptionSchema = z.object({ adoptedAt: text(128), suppliedPid: z.number().int().positive(), verifiedProcStart: text(512), userConfirmed: z.boolean() });
const storedJobSchema = z.object({ version: z.number().int(), job: publicJobSchema, creation: z.object({ daemonBuild: text(512), schemaVersion: z.number().int().positive(), adoption: adoptionSchema.optional() }) });
const outputOverlaySchema = z.object({ version: z.literal(STORE_VERSION), revision: z.string().regex(/^\d+$/), updatedAt: text(128), output: outputSchema });
const highwaterSchema = z.object({ version: z.literal(STORE_VERSION), nextRevision: z.number().int().positive() });
const auditSchema = z.object({ version: z.literal(STORE_VERSION), type: z.enum(['prepare', 'commit']), eventId: text(128), revision: z.string().regex(/^\d+$/), jobId: jobIdSchema, recordHash: text(128), state: stateSchema, at: text(128) });
const retirementSchema = z.object({ version: z.literal(1), jobId: jobIdSchema, revision: z.string().regex(/^\d+$/).optional(), binding: z.string().regex(/^[a-f0-9]{64}$/), quarantineName: z.string().regex(/^[A-Za-z0-9_-]{1,220}$/), createdAt: text(128) });

type StoredJob = z.infer<typeof storedJobSchema>;
type OutputOverlay = z.infer<typeof outputOverlaySchema>;
export type JobRegistryErrorCode = 'JobRegistryNotLoaded' | 'JobRegistrySchemaTooNew' | 'JobRegistryInvalid' | 'JobRegistryNotFound' | 'JobRegistryProvenanceInvalid' | 'JobRegistryLimitExceeded' | 'JobRegistrySamplingTargetChanged';
export class JobRegistryError extends Error {
  constructor(message: string, readonly code: JobRegistryErrorCode) { super(message); this.name = 'JobRegistryError'; }
}

export interface JobProvenanceValidator { hasTask(rootSessionId: string, ref: TaskRef): boolean | Promise<boolean>; }
export interface JobRegistryOptions {
  now?: () => Date;
  newId?: () => string;
  daemonBuild?: string;
  provenanceValidator?: JobProvenanceValidator;
  /** Test seam for proving failed writes do not publish a state change. */
  persist?: (path: string, contents: string) => Promise<void>;
  appendAudit?: (path: string, line: string) => Promise<void>;
  /** Test seams for retirement crash boundaries. */
  retirementPersist?: (path: string, contents: string) => Promise<void>;
  retirementRename?: (source: string, destination: string) => Promise<void>;
}
export interface RetirementIntent { jobId: string; revision?: string; binding: string; quarantineName: string; createdAt: string; }
export interface RetirementProof { kind: 'owner-retired'; verifiedAt: string; }
export interface RetirementComplete { type: 'job.removed'; jobId: string; revision: string; quarantinePath: string; }
export interface CreateJobInput {
  jobId?: string;
  kind: DetachedJobKind;
  ownership: DetachedJobOwnership;
  label: string;
  command?: DetachedJob['command'];
  cwd?: string;
  provenance: DetachedJobProvenance;
  process?: DetachedJob['process'];
  state?: DetachedJobState;
  deliverOnExit?: boolean;
  adoption?: { adoptedAt: string; suppliedPid: number; verifiedProcStart: string; userConfirmed: boolean };
}
export interface LifecycleUpdate { state: DetachedJobState; process?: DetachedJob['process']; exit?: DetachedJob['exit']; stale?: DetachedJob['stale']; }
export interface OutputUpdate { startCursor: string; endCursor: string; retainedBytes: number; truncatedBeforeCursor?: string; unreadBytes: number; unreadLines?: number; lastOutputAt?: string; }
export interface SamplingUpdate {
  mode?: 'off' | 'manual';
  targetSessionId?: string;
  sampledCursor?: string;
  lastSampledAt?: string;
  lastSampleResult?: 'ok' | 'target-unavailable' | 'truncated' | 'error';
  /** Conditional metadata completion guard; never persisted. */
  expectedTargetSessionId?: string;
}
export interface CompletionUpdate extends DetachedJobCompletion {}

/** Return a safe path for a job record. IDs are deliberately not arbitrary paths. */
export function jobRegistryDirectory(vsagentDir: string): string { return join(vsagentDir, 'jobs'); }
export function jobRecordPath(vsagentDir: string, jobId: string): string {
  if (!jobIdSchema.safeParse(jobId).success) throw new JobRegistryError('Invalid detached job id.', 'JobRegistryInvalid');
  return join(jobRegistryDirectory(vsagentDir), jobId, 'job.json');
}
function outputOverlayPath(vsagentDir: string, jobId: string): string { return join(jobRegistryDirectory(vsagentDir), jobId, 'output-projection.json'); }

export class JobRegistry {
  private readonly root: string;
  private readonly now: () => Date;
  private readonly newId: () => string;
  private readonly daemonBuild: string;
  private readonly validator: JobProvenanceValidator | undefined;
  private readonly persist: (path: string, contents: string) => Promise<void>;
  private readonly auditAppend: (path: string, line: string) => Promise<void>;
  private readonly retirementPersist: (path: string, contents: string) => Promise<void>;
  private readonly retirementRename: (source: string, destination: string) => Promise<void>;
  private readonly jobs = new Map<string, StoredJob>();
  private readonly outputOverlays = new Map<string, OutputOverlay>();
  private readonly recovered = new Set<string>();
  private readonly reservedIds = new Set<string>();
  private readonly retirements = new Map<string, RetirementIntent>();
  private readonly externalRetirements = new Set<string>();
  private queue = Promise.resolve();
  private loaded = false;
  private loading = false;
  private unavailable = false;
  private writeBlocked = false;
  private nextRevision = 1;
  private diagnosticList: string[] = [];

  constructor(vsagentDir: string, options: JobRegistryOptions = {}) {
    this.root = jobRegistryDirectory(vsagentDir); this.now = options.now ?? (() => new Date()); this.newId = options.newId ?? randomUUID;
    this.daemonBuild = options.daemonBuild ?? 'unknown'; this.validator = options.provenanceValidator; this.persist = options.persist ?? atomicWrite; this.auditAppend = options.appendAudit ?? appendAudit; this.retirementPersist = options.retirementPersist ?? durableAtomicWrite; this.retirementRename = options.retirementRename ?? rename;
  }

  get diagnostics(): readonly string[] { return [...this.diagnosticList]; }

  async load(): Promise<void> {
    if (this.loaded || this.loading || this.unavailable) throw new JobRegistryError('Job registry may only be loaded once.', 'JobRegistryNotLoaded');
    this.loading = true; this.jobs.clear(); this.reservedIds.clear(); this.retirements.clear(); this.externalRetirements.clear(); this.diagnosticList = [];
    await this.assertSafeRoot(false);
    await this.loadRetirements();
    await this.loadExternalRetirements();
    let entries: import('node:fs').Dirent[];
    try { entries = await readdir(this.root, { withFileTypes: true, encoding: 'utf8' }); } catch (error: any) { if (error?.code === 'ENOENT') { if (this.retirements.size > 0) { this.writeBlocked = true; this.note('Revision fence is missing with a retirement journal; recovery is required.'); } this.loaded = true; this.loading = false; return; } this.loading = false; throw error; }
    const highwater = await this.loadHighwater();
    if (highwater === 1 && (entries.some((entry) => entry.isDirectory() && !entry.isSymbolicLink() && jobIdSchema.safeParse(entry.name).success) || this.retirements.size > 0)) { this.writeBlocked = true; this.note('Revision fence is missing with existing job records or retirement journal; recovery is required.'); }
    const audit = await this.loadAudit();
    let maxRevision = highwater - 1;
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || !jobIdSchema.safeParse(entry.name).success) { this.note(`Ignored unsafe job entry ${entry.name}.`); continue; }
      this.reservedIds.add(entry.name); const path = join(this.root, entry.name, 'job.json');
      try {
        const stat = await lstat(path);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_RECORD_BYTES) throw new Error('record is not a bounded regular file');
        const contents = await readFile(path, 'utf8'); const decoded: unknown = JSON.parse(contents);
        if (typeof decoded === 'object' && decoded !== null && 'version' in decoded && typeof (decoded as { version: unknown }).version === 'number' && (decoded as { version: number }).version > STORE_VERSION) { this.unavailable = true; throw new JobRegistryError('Job registry schema is newer than this daemon.', 'JobRegistrySchemaTooNew'); }
        const parsed = storedJobSchema.safeParse(decoded);
        if (!parsed.success) throw new Error('record schema is invalid');
        if (parsed.data.version !== STORE_VERSION || parsed.data.job.jobId !== entry.name) throw new Error('record version or identity is invalid');
        if (parsed.data.job.provenance.task && parsed.data.job.provenance.sessionId !== parsed.data.job.provenance.task.rootSessionId) throw new Error('record task provenance root does not match session');
        const revision = revisionNumber(parsed.data.job.revision);
        const overlay = await this.readOutputOverlay(entry.name);
        if (overlay !== undefined) { this.outputOverlays.set(entry.name, overlay); maxRevision = Math.max(maxRevision, revisionNumber(overlay.revision)); }
        this.jobs.set(entry.name, parsed.data); this.recovered.add(entry.name); maxRevision = Math.max(maxRevision, revision);
      } catch (error) {
        // A job record can be individually historical/corrupt and safely
        // skipped, but its separate output overlay changes the projection of
        // an otherwise valid job. Treat an invalid overlay as store
        // unavailable: never advertise a verified empty list in that case.
        if (error instanceof JobRegistryError && (error.code === 'JobRegistrySchemaTooNew' || error.code === 'JobRegistryInvalid')) { this.jobs.clear(); this.unavailable = true; throw error; }
        this.note(`Skipped unreadable job record ${entry.name}.`);
      }
    }
    const retirementHighwater = Math.max(0, ...[...this.retirements.values()].map((intent) => intent.revision ? revisionNumber(intent.revision) : 0));
    this.nextRevision = Math.max(highwater, checkedNext(maxRevision), checkedNext(retirementHighwater));
    await this.reconcileAudit(audit); this.loaded = true; this.loading = false;
  }

  list(): { jobs: DetachedJob[]; snapshotRevision: string } { this.assertReady(); return { jobs: [...this.jobs.entries()].map(([id, job]) => publicJob(job, this.recovered.has(id), this.outputOverlays.get(id))), snapshotRevision: String(this.nextRevision - 1) }; }
  get(jobId: string): DetachedJob | undefined { this.assertReady(); return this.jobs.has(jobId) ? publicJob(this.jobs.get(jobId)!, this.recovered.has(jobId), this.outputOverlays.get(jobId)) : undefined; }
  retirementIntents(): readonly RetirementIntent[] { this.assertReady(); return [...this.retirements.values()].map(clone); }
  /** Keeps an ID unavailable while a coordinator journal survives after the registry journal finishes. */
  async reserveExternalRetirement(jobId: string): Promise<void> { return this.mutate(async () => { this.assertWritable(); validJobId(jobId); if (!this.retirements.has(jobId)) throw new JobRegistryError('Retirement intent not found.', 'JobRegistryNotFound'); await safeDirectory(this.externalRetirementDirectory()); await durableAtomicWrite(this.externalRetirementPath(jobId), JSON.stringify({ version: 1, jobId })); this.externalRetirements.add(jobId); this.reservedIds.add(jobId); }); }
  async releaseExternalRetirement(jobId: string): Promise<void> { return this.mutate(async () => { this.assertWritable(); validJobId(jobId); try { await unlink(this.externalRetirementPath(jobId)); } catch (error: any) { if (error?.code !== 'ENOENT') throw error; } await syncDirectory(this.externalRetirementDirectory()); this.externalRetirements.delete(jobId); if (!this.retirements.has(jobId)) this.reservedIds.delete(jobId); }); }

  async beginRetirement(jobId: string): Promise<RetirementIntent> {
    return this.mutate(async () => {
      this.assertWritable(); validJobId(jobId);
      const existing = this.retirements.get(jobId); if (existing) return clone(existing);
      if (this.retirements.size >= MAX_RETAINED_JOBS) throw new JobRegistryError('Detached job retirement journal limit reached.', 'JobRegistryLimitExceeded');
      if (!this.jobs.has(jobId)) throw new JobRegistryError('Detached job not found.', 'JobRegistryNotFound');
      // Bind the intent to the record that rename will actually carry, not a
      // cache/projection that may have changed independently on disk.
      const stored = await this.readStoredJob(join(this.root, jobId), jobId);
      const finished = stored.job.finishedAt ? Date.parse(stored.job.finishedAt) : NaN;
      if (!terminal(stored.job.state) || !Number.isFinite(finished) || this.now().getTime() - finished < 7 * 24 * 60 * 60 * 1000) throw new JobRegistryError('Detached job is not a trustworthy expiry candidate.', 'JobRegistryInvalid');
      const intent: RetirementIntent = { jobId, binding: retirementBinding(stored), quarantineName: `${jobId}-${randomUUID()}`, createdAt: this.now().toISOString() };
      await this.persistRetirementOrFence(intent); this.retirements.set(jobId, intent); this.reservedIds.add(jobId); return clone(intent);
    });
  }

  async completeRetirement(intent: RetirementIntent, proof: RetirementProof): Promise<RetirementComplete> {
    const captured = clone({ intent, proof }); return this.mutate(async () => {
      this.assertWritable(); const current = this.retirements.get(captured.intent?.jobId);
      if (!current || !matchesRetirement(current, captured.intent) || captured.proof?.kind !== 'owner-retired' || !validTime(captured.proof.verifiedAt)) throw new JobRegistryError('Invalid retirement completion.', 'JobRegistryInvalid');
      const source = join(this.root, current.jobId); const destination = this.quarantinePath(current);
      await this.assertSafeRetirementDirectories();
      const sourcePresent = await safeDirectoryPresent(source); const destinationPresent = await safeDirectoryPresent(destination);
      if (sourcePresent && destinationPresent) throw new JobRegistryError('Retirement quarantine conflicts with an active job directory.', 'JobRegistryInvalid');
      if (sourcePresent) await this.assertRetirementBinding(source, current);
      else if (destinationPresent) await this.assertRetirementBinding(destination, current);
      else throw new JobRegistryError('Retirement job directory is unavailable.', 'JobRegistryInvalid');
      let finalized = current;
      if (sourcePresent) {
        // The removal revision is deliberately reserved at the point the active
        // directory is about to move. A failed rename leaves its old revision
        // consumed; a retry reserves a new one after any intervening updates.
        finalized = { ...current, revision: String(await this.reserveRevision()) };
        await this.persistRetirementOrFence(finalized); this.retirements.set(finalized.jobId, finalized);
      }
      if (sourcePresent) {
        try { await this.retirementRename(source, destination); await syncDirectory(this.root); await syncDirectory(dirname(destination)); }
        catch (error) {
          if (!await safeDirectoryPresent(source) && await safeDirectoryPresent(destination)) this.hideRetired(finalized.jobId);
          throw error;
        }
      }
      if (!finalized.revision) throw new JobRegistryError('Retirement removal revision is unavailable.', 'JobRegistryInvalid');
      this.hideRetired(finalized.jobId);
      return { type: 'job.removed', jobId: finalized.jobId, revision: finalized.revision!, quarantinePath: destination };
    });
  }

  async finishRetirementCleanup(jobId: string): Promise<void> {
    return this.mutate(async () => {
      this.assertWritable(); const intent = this.retirements.get(jobId); if (!intent) throw new JobRegistryError('Retirement intent not found.', 'JobRegistryNotFound');
      if (!intent.revision || this.jobs.has(jobId) || await safeDirectoryPresent(join(this.root, intent.jobId)) || await safeDirectoryPresent(this.quarantinePath(intent))) throw new JobRegistryError('Retirement durable job state remains present.', 'JobRegistryInvalid');
      try { await unlink(this.retirementPath(jobId)); }
      catch (error: any) { if (error?.code !== 'ENOENT') throw error; }
      // If a prior unlink committed but its directory fsync reported an error,
      // a retry must be able to finish the same validated cleanup.
      await syncDirectory(this.retirementDirectory()); this.retirements.delete(jobId); if (!this.externalRetirements.has(jobId)) this.reservedIds.delete(jobId);
    });
  }

  async create(input: CreateJobInput): Promise<DetachedJob> {
    const captured = clone(input); return this.mutate(async () => {
      this.assertWritable();
      if (this.jobs.size >= MAX_RETAINED_JOBS) throw new JobRegistryError('Detached job retention limit reached.', 'JobRegistryLimitExceeded');
      const jobId = captured.jobId ?? this.newId(); if (!jobIdSchema.safeParse(jobId).success || this.reservedIds.has(jobId)) throw new JobRegistryError('Invalid or duplicate detached job id.', 'JobRegistryInvalid');
      await this.validateProvenance(captured.provenance);
      if (captured.deliverOnExit !== undefined && typeof captured.deliverOnExit !== 'boolean') throw new JobRegistryError('Invalid detached job completion opt-in.', 'JobRegistryInvalid');
      if (captured.deliverOnExit === true && (captured.ownership !== 'managed' || captured.kind === 'adopted-process' || !captured.provenance.sessionId)) throw new JobRegistryError('On-exit completion requires a managed job with an originating session.', 'JobRegistryProvenanceInvalid');
      const at = this.now().toISOString(); const state = captured.state ?? 'starting'; const revision = String(await this.reserveRevision());
      const job = publicJobSchema.parse({ jobId, kind: captured.kind, ownership: captured.ownership, label: captured.label, command: captured.command, cwd: captured.cwd, createdAt: at, updatedAt: at, startedAt: state === 'running' ? at : undefined, finishedAt: terminal(state) ? at : undefined, provenance: captured.provenance, process: captured.process, state, control: { canStop: false, canOpenTerminal: false }, output: { startCursor: 'g0:0', endCursor: 'g0:0', retainedBytes: 0, unreadBytes: 0 }, sampling: { mode: 'off', sampledCursor: 'g0:0' }, ...(captured.deliverOnExit ? { completion: { state: 'pending' } } : {}), revision });
      const stored = storedJobSchema.parse({ version: STORE_VERSION, job, creation: { daemonBuild: this.daemonBuild, schemaVersion: STORE_VERSION, adoption: captured.adoption } });
      const auditPending = await this.commit(stored); this.jobs.set(jobId, stored); this.reservedIds.add(jobId); if (auditPending) this.note(`Job ${jobId} metadata committed; audit commit is pending recovery.`); return publicJob(stored);
    });
  }

  async recordLifecycle(jobId: string, update: LifecycleUpdate): Promise<DetachedJob> {
    const captured = clone(update); return this.mutate(async () => {
      this.assertWritable();
      const previous = this.activeJob(jobId);
      if (terminal(previous.job.state) && !terminal(captured.state)) throw new JobRegistryError('Terminal detached jobs cannot return to a live state.', 'JobRegistryInvalid');
      const at = this.now().toISOString(); const job = publicJobSchema.parse({ ...previous.job, state: captured.state, process: captured.process ?? previous.job.process, exit: captured.exit ?? previous.job.exit, stale: captured.stale, updatedAt: at, startedAt: previous.job.startedAt ?? (captured.state === 'running' ? at : undefined), finishedAt: terminal(captured.state) ? previous.job.finishedAt ?? at : undefined, revision: String(await this.reserveRevision()) });
      const stored = storedJobSchema.parse({ ...previous, job }); const auditPending = await this.commit(stored); this.jobs.set(jobId, stored); this.recovered.delete(jobId); if (auditPending) this.note(`Job ${jobId} metadata committed; audit commit is pending recovery.`); return publicJob(stored);
    });
  }

  /**
   * The output bytes and reader watermark live in JobOutputStore, but their
   * public projection is part of the durable job record.  Recording a new
   * projection advances the registry revision, which makes an acknowledgement
   * observable to clients after reconnect instead of merely changing a side
   * file beneath an otherwise identical job.
   */
  async recordOutput(jobId: string, output: OutputUpdate): Promise<DetachedJob> {
    const captured = clone(output); return this.mutate(async () => {
      this.assertWritable();
      const previous = this.activeJob(jobId);
      const at = this.now().toISOString();
      const job = publicJobSchema.parse({ ...previous.job, output: captured, updatedAt: at, revision: String(await this.reserveRevision()) });
      const stored = storedJobSchema.parse({ ...previous, job });
      // Output capture can update many times per second. Keep its durable
      // projection in a separate atomic overlay so it advances the shared
      // revision fence without manufacturing lifecycle-audit entries.
      const overlay = outputOverlaySchema.parse({ version: STORE_VERSION, revision: job.revision, updatedAt: at, output: captured });
      const path = outputOverlayPath(dirname(this.root), jobId);
      await this.assertSafeRoot(true);
      await ensureSafeJobDirectory(dirname(path));
      await atomicWrite(path, JSON.stringify(overlay));
      this.outputOverlays.set(jobId, overlay);
      return publicJob(previous, this.recovered.has(jobId), overlay);
    });
  }

  /** Updates sampling metadata only. Reader cursors remain owned by JobOutputStore. */
  async recordSampling(jobId: string, update: SamplingUpdate): Promise<DetachedJob> {
    const captured = clone(update); return this.mutate(async () => {
      this.assertWritable();
      const previous = this.activeJob(jobId);
      const parsed = z.object({ mode: z.enum(['off', 'manual']).optional(), targetSessionId: text(512).optional(), sampledCursor: text(512).optional(), lastSampledAt: text(128).optional(), lastSampleResult: z.enum(['ok', 'target-unavailable', 'truncated', 'error']).optional(), expectedTargetSessionId: text(512).optional() }).safeParse(captured);
      if (!parsed.success) throw new JobRegistryError('Invalid detached job sampling update.', 'JobRegistryInvalid');
      const current = previous.job.sampling;
      if (parsed.data.expectedTargetSessionId !== undefined && (current.targetSessionId ?? previous.job.provenance.sessionId) !== parsed.data.expectedTargetSessionId)
        throw new JobRegistryError('Sampling target changed while metadata was pending.', 'JobRegistrySamplingTargetChanged');
      const targetChanged = parsed.data.targetSessionId !== undefined && parsed.data.targetSessionId !== current.targetSessionId;
      if (targetChanged && parsed.data.sampledCursor === undefined) throw new JobRegistryError('Sampling target switch requires its current reader cursor.', 'JobRegistryInvalid');
      const sampling = {
        ...current,
        ...(parsed.data.mode === undefined ? {} : { mode: parsed.data.mode }),
        ...(parsed.data.targetSessionId === undefined ? {} : { targetSessionId: parsed.data.targetSessionId }),
        ...(parsed.data.sampledCursor === undefined ? {} : { sampledCursor: parsed.data.sampledCursor }),
        ...(targetChanged ? { lastSampledAt: undefined, lastSampleResult: undefined } : {}),
        ...(parsed.data.lastSampledAt === undefined ? {} : { lastSampledAt: parsed.data.lastSampledAt }),
        ...(parsed.data.lastSampleResult === undefined ? {} : { lastSampleResult: parsed.data.lastSampleResult }),
      };
      if (parsed.data.mode === 'manual' || parsed.data.mode === 'off') delete sampling.intervalMs;
      const at = this.now().toISOString();
      const job = publicJobSchema.parse({ ...previous.job, sampling, updatedAt: at, revision: String(await this.reserveRevision()) });
      const stored = storedJobSchema.parse({ ...previous, job }); const auditPending = await this.commit(stored); this.jobs.set(jobId, stored);
      if (auditPending) this.note(`Job ${jobId} metadata committed; audit commit is pending recovery.`);
      return publicJob(stored, this.recovered.has(jobId), this.outputOverlays.get(jobId));
    });
  }

  /** Updates the informational completion projection for an existing opt-in only. */
  async recordCompletion(jobId: string, update: CompletionUpdate): Promise<DetachedJob> {
    const captured = clone(update); return this.mutate(async () => {
      this.assertWritable();
      const previous = this.activeJob(jobId);
      const parsed = completionSchema.safeParse(captured);
      if (!parsed.success) throw new JobRegistryError('Invalid detached job completion update.', 'JobRegistryInvalid');
      if (previous.job.completion === undefined || previous.job.ownership !== 'managed' || previous.job.kind === 'adopted-process' || !previous.job.provenance.sessionId)
        throw new JobRegistryError('On-exit completion was not enabled for this detached job.', 'JobRegistryInvalid');
      const completion: DetachedJobCompletion = {
        state: parsed.data.state,
        ...(parsed.data.reason === undefined ? {} : { reason: parsed.data.reason }),
        ...(parsed.data.deliveredAt === undefined ? {} : { deliveredAt: parsed.data.deliveredAt }),
      };
      if (sameCompletion(previous.job.completion, completion)) return publicJob(previous, this.recovered.has(jobId), this.outputOverlays.get(jobId));
      const at = this.now().toISOString();
      const job = publicJobSchema.parse({ ...previous.job, completion, updatedAt: at, revision: String(await this.reserveRevision()) });
      const stored = storedJobSchema.parse({ ...previous, job }); const auditPending = await this.commit(stored); this.jobs.set(jobId, stored);
      if (auditPending) this.note(`Job ${jobId} metadata committed; audit commit is pending recovery.`);
      return publicJob(stored, this.recovered.has(jobId), this.outputOverlays.get(jobId));
    });
  }

  private async validateProvenance(provenance: DetachedJobProvenance): Promise<void> {
    const parsed = provenanceSchema.safeParse(provenance); if (!parsed.success) throw new JobRegistryError('Invalid detached job provenance.', 'JobRegistryProvenanceInvalid');
    const task = parsed.data.task; if (!task) return;
    if (!parsed.data.sessionId || parsed.data.sessionId !== task.rootSessionId || !this.validator || !await this.validator.hasTask(task.rootSessionId, task)) throw new JobRegistryError('Detached job task provenance is not a canonical task in its named root session.', 'JobRegistryProvenanceInvalid');
  }
  private activeJob(jobId: string): StoredJob {
    if (this.retirements.has(jobId)) throw new JobRegistryError('Detached job is retiring.', 'JobRegistryNotFound');
    const previous = this.jobs.get(jobId); if (!previous) throw new JobRegistryError('Detached job not found.', 'JobRegistryNotFound'); return previous;
  }
  private retirementDirectory(): string { return join(dirname(this.root), 'job-retirements'); }
  private externalRetirementDirectory(): string { return join(dirname(this.root), 'job-external-retirements'); }
  private externalRetirementPath(jobId: string): string { validJobId(jobId); return join(this.externalRetirementDirectory(), `${jobId}.json`); }
  private retirementPath(jobId: string): string { validJobId(jobId); return join(this.retirementDirectory(), `${jobId}.json`); }
  private quarantinePath(intent: RetirementIntent): string { return join(dirname(this.root), 'job-quarantine', intent.quarantineName); }
  private async assertSafeRetirementDirectories(): Promise<void> {
    await safeDirectory(this.retirementDirectory()); await safeDirectory(dirname(this.quarantinePath({ jobId: 'x', revision: '1', binding: '0'.repeat(64), quarantineName: 'x', createdAt: 'x' })));
  }
  private async saveRetirement(intent: RetirementIntent): Promise<void> {
    await this.assertSafeRetirementDirectories(); const contents = JSON.stringify({ version: 1, ...intent });
    if (Buffer.byteLength(contents, 'utf8') > 4_096) throw new JobRegistryError('Retirement intent exceeds its durable limit.', 'JobRegistryInvalid');
    await this.retirementPersist(this.retirementPath(intent.jobId), contents); await syncDirectory(this.retirementDirectory());
  }
  /** A throw from an atomic writer can follow its rename. Fence this process if
   * the exact journal is now readable, so it cannot publish new job state. */
  private async persistRetirementOrFence(intent: RetirementIntent): Promise<void> {
    try { await this.saveRetirement(intent); }
    catch (error) {
      const durable = await this.readRetirement(this.retirementPath(intent.jobId)).catch(() => undefined);
      if (durable && sameIntent(durable, intent)) { this.retirements.set(intent.jobId, durable); this.reservedIds.add(intent.jobId); }
      throw error;
    }
  }
  private async loadRetirements(): Promise<void> {
    const directory = this.retirementDirectory();
    let handle: Awaited<ReturnType<typeof opendir>>;
    try { const info = await lstat(directory); if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(); handle = await opendir(directory, { encoding: 'utf8' }); }
    catch (error: any) { if (error?.code === 'ENOENT') return; this.unavailable = true; throw new JobRegistryError('Retirement journal is unavailable or corrupt.', 'JobRegistryInvalid'); }
    try {
      let count = 0;
      for await (const entry of handle) {
        if (++count > MAX_RETAINED_JOBS + 32) throw new Error('journal scan exceeds bound');
        // Only our own unlinked-after-crash temporary form is harmless. Every
        // other unexpected entry blocks mutation rather than being ignored.
        if (await this.isRetirementCrashTemp(directory, entry)) continue;
        if (!entry.isFile() || entry.isSymbolicLink() || !entry.name.endsWith('.json')) throw new Error('unsafe journal entry');
        const intent = await this.readRetirement(join(directory, entry.name));
        if (!intent || entry.name !== `${intent.jobId}.json` || !intent.quarantineName.startsWith(`${intent.jobId}-`)) throw new Error('invalid journal entry');
        this.retirements.set(intent.jobId, intent); this.reservedIds.add(intent.jobId);
        if (this.retirements.size > MAX_RETAINED_JOBS) throw new Error('journal capacity');
      }
    } catch { this.unavailable = true; throw new JobRegistryError('Retirement journal is unavailable or corrupt.', 'JobRegistryInvalid'); }
  }
  private async loadExternalRetirements(): Promise<void> {
    const service = join(dirname(this.root), 'job-retirement-service'); const present = new Set<string>();
    try { const dir = await opendir(service); try { let count = 0; for await (const entry of dir) { if (++count > MAX_RETAINED_JOBS + 32) throw new Error(); if (entry.isFile() && !entry.isSymbolicLink() && /^([A-Za-z0-9][A-Za-z0-9_-]{0,127})\.json$/.test(entry.name)) present.add(entry.name.slice(0, -5)); } } finally { await dir.close().catch(() => undefined); } } catch (error: any) { if (error?.code !== 'ENOENT') { this.unavailable = true; throw new JobRegistryError('External retirement journal is unavailable.', 'JobRegistryInvalid'); } }
    const directory = this.externalRetirementDirectory(); let entries: import('node:fs').Dirent[];
    try { entries = await readdir(directory, { withFileTypes: true, encoding: 'utf8' }); } catch (error: any) { if (error?.code === 'ENOENT') { for (const id of present) { this.externalRetirements.add(id); this.reservedIds.add(id); } return; } throw error; }
    if (entries.length > MAX_RETAINED_JOBS) throw new JobRegistryError('External retirement reservation exceeds its bound.', 'JobRegistryInvalid');
    for (const entry of entries) { if (!entry.isFile() || entry.isSymbolicLink() || !entry.name.endsWith('.json')) throw new JobRegistryError('External retirement reservation is unsafe.', 'JobRegistryInvalid'); const id = entry.name.slice(0, -5); validJobId(id); const value = JSON.parse(await readFile(join(directory, entry.name), 'utf8')) as { version?: unknown; jobId?: unknown }; if (value.version !== 1 || value.jobId !== id) throw new JobRegistryError('External retirement reservation is invalid.', 'JobRegistryInvalid'); if (present.has(id)) { this.externalRetirements.add(id); this.reservedIds.add(id); } else { await unlink(join(directory, entry.name)); } }
    for (const id of present) { this.externalRetirements.add(id); this.reservedIds.add(id); }
  }
  private async readRetirement(path: string): Promise<RetirementIntent | undefined> {
    try {
      const info = await lstat(path); if (!info.isFile() || info.isSymbolicLink() || info.size > 4_096) throw new Error();
      const decoded = retirementSchema.parse(JSON.parse(await readFile(path, 'utf8')));
      return { jobId: decoded.jobId, ...(decoded.revision === undefined ? {} : { revision: decoded.revision }), binding: decoded.binding, quarantineName: decoded.quarantineName, createdAt: decoded.createdAt };
    } catch (error: any) { if (error?.code === 'ENOENT') return undefined; throw error; }
  }
  private async isRetirementCrashTemp(directory: string, entry: import('node:fs').Dirent): Promise<boolean> {
    if (!retirementTempName.test(entry.name)) return false;
    const info = await lstat(join(directory, entry.name));
    if (!info.isFile() || info.isSymbolicLink() || info.size > 4_096) throw new Error('unsafe retirement temporary');
    return true;
  }
  private async assertRetirementBinding(directory: string, intent: RetirementIntent): Promise<void> {
    try { const stored = await this.readStoredJob(directory, intent.jobId); if (retirementBinding(stored) !== intent.binding) throw new Error(); }
    catch { throw new JobRegistryError('Retirement intent does not match its durable job record.', 'JobRegistryInvalid'); }
  }
  private async readStoredJob(directory: string, jobId: string): Promise<StoredJob> {
    const path = join(directory, 'job.json');
    try {
      const info = await lstat(path); if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_RECORD_BYTES) throw new Error();
      const stored = storedJobSchema.parse(JSON.parse(await readFile(path, 'utf8')));
      if (stored.job.jobId !== jobId) throw new Error(); return stored;
    } catch { throw new JobRegistryError('Detached job record is unavailable or invalid.', 'JobRegistryInvalid'); }
  }
  private hideRetired(jobId: string): void { this.jobs.delete(jobId); this.outputOverlays.delete(jobId); this.recovered.delete(jobId); }
  private async write(stored: StoredJob): Promise<void> { await this.assertSafeRoot(true); const path = jobRecordPath(dirname(this.root), stored.job.jobId); await ensureSafeJobDirectory(dirname(path)); const contents = JSON.stringify(encode(stored)); if (Buffer.byteLength(contents, 'utf8') > MAX_RECORD_BYTES) throw new JobRegistryError('Detached job metadata exceeds the durable record limit.', 'JobRegistryInvalid'); await this.persist(path, contents); }
  private async reserveRevision(): Promise<number> {
    await this.assertSafeRoot(true); const revision = this.nextRevision; const next = checkedNext(revision);
    try { await durableAtomicWrite(this.highwaterPath(), JSON.stringify({ version: STORE_VERSION, nextRevision: next })); }
    catch (error) {
      // A directory fsync may report failure after rename. Never reuse a
      // revision if its durable highwater may already have advanced.
      const persisted = await this.loadHighwater(); if (persisted >= next) this.nextRevision = persisted;
      throw error;
    }
    this.nextRevision = next; return revision;
  }
  private async commit(stored: StoredJob): Promise<boolean> {
    const event = auditEntry(stored);
    await this.preflightAuditCapacity(event);
    await this.appendAudit({ ...event, type: 'prepare' });
    await this.write(stored);
    try { await this.appendAudit({ ...event, type: 'commit' }); return false; }
    catch { this.writeBlocked = true; return true; }
  }
  private highwaterPath(): string { return join(this.root, 'revision.json'); }
  private auditPath(jobId: string): string { return join(this.root, jobId, 'events.jsonl'); }
  private async appendAudit(entry: z.infer<typeof auditSchema>): Promise<void> { await this.assertSafeRoot(true); const path = this.auditPath(entry.jobId); await ensureSafeJobDirectory(dirname(path)); const line = `\n${JSON.stringify(entry)}`; let existing = 0; try { const stat = await lstat(path); if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_AUDIT_BYTES) throw new JobRegistryError('Unsafe detached job audit file.', 'JobRegistryInvalid'); existing = stat.size; } catch (error: any) { if (error?.code !== 'ENOENT') throw error; } if (existing + Buffer.byteLength(line, 'utf8') > MAX_AUDIT_BYTES) throw new JobRegistryError('Detached job audit exceeds its durable limit.', 'JobRegistryInvalid'); await this.auditAppend(path, line); }
  private async readOutputOverlay(jobId: string): Promise<OutputOverlay | undefined> {
    const path = outputOverlayPath(dirname(this.root), jobId);
    try { const stat = await lstat(path); if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_RECORD_BYTES) throw new Error(); const decoded: unknown = JSON.parse(await readFile(path, 'utf8')); if (typeof decoded === 'object' && decoded !== null && 'version' in decoded && typeof (decoded as { version: unknown }).version === 'number' && (decoded as { version: number }).version > STORE_VERSION) throw new JobRegistryError('Detached job output projection schema is newer than this daemon.', 'JobRegistrySchemaTooNew'); const parsed = outputOverlaySchema.safeParse(decoded); if (!parsed.success) throw new Error(); return parsed.data; }
    catch (error: any) { if (error?.code === 'ENOENT') return undefined; if (error instanceof JobRegistryError) throw error; throw new JobRegistryError('Detached job output projection is invalid.', 'JobRegistryInvalid'); }
  }
  private async preflightAuditCapacity(event: Omit<z.infer<typeof auditSchema>, 'type'>): Promise<void> {
    const path = this.auditPath(event.jobId); let existing = 0;
    try { const stat = await lstat(path); if (!stat.isFile() || stat.isSymbolicLink()) throw new JobRegistryError('Unsafe detached job audit file.', 'JobRegistryInvalid'); existing = stat.size; } catch (error: any) { if (error?.code !== 'ENOENT') throw error; }
    const bytes = Buffer.byteLength(`\n${JSON.stringify({ ...event, type: 'prepare' })}\n${JSON.stringify({ ...event, type: 'commit' })}`, 'utf8');
    if (existing + bytes > MAX_AUDIT_BYTES) throw new JobRegistryError('Detached job audit lacks room for an atomic metadata commit.', 'JobRegistryInvalid');
  }
  private async assertSafeRoot(create: boolean): Promise<void> { try { const stat = await lstat(this.root); if (!stat.isDirectory() || stat.isSymbolicLink()) throw new JobRegistryError('Unsafe detached job registry directory.', 'JobRegistryInvalid'); } catch (error: any) { if (error?.code === 'ENOENT' && create) { await mkdir(this.root, { recursive: true }); const stat = await lstat(this.root); if (!stat.isDirectory() || stat.isSymbolicLink()) throw new JobRegistryError('Unsafe detached job registry directory.', 'JobRegistryInvalid'); return; } if (error?.code === 'ENOENT') return; throw error; } }
  private async loadHighwater(): Promise<number> { try { const stat = await lstat(this.highwaterPath()); if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_RECORD_BYTES) throw new Error('unsafe revision fence'); const parsed = highwaterSchema.safeParse(JSON.parse(await readFile(this.highwaterPath(), 'utf8'))); if (!parsed.success) throw new Error('invalid revision fence'); return parsed.data.nextRevision; } catch (error: any) { if (error?.code === 'ENOENT') return 1; this.unavailable = true; throw new JobRegistryError('Detached job revision fence is unreadable; recovery is required.', 'JobRegistryInvalid'); } }
  private async loadAudit(): Promise<Map<string, z.infer<typeof auditSchema>[]>> {
    const audit = new Map<string, z.infer<typeof auditSchema>[]>();
    let entries: import('node:fs').Dirent[];
    try { entries = await readdir(this.root, { withFileTypes: true, encoding: 'utf8' }); } catch { return audit; }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || !jobIdSchema.safeParse(entry.name).success) continue;
      const path = this.auditPath(entry.name);
      try {
        const stat = await lstat(path);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_AUDIT_BYTES) throw new Error('unsafe audit');
        const raw = await readFile(path, 'utf8');
        const lines = raw.split('\n'); const events: z.infer<typeof auditSchema>[] = [];
        const tornTail = raw.length > 0 && !raw.endsWith('\n');
        for (let index = 0; index < lines.length; index++) {
          if (!lines[index]) continue;
          try {
            const parsed = auditSchema.parse(JSON.parse(lines[index]!));
            if (parsed.jobId !== entry.name) throw new Error('wrong job');
            events.push(parsed);
          } catch {
            if (tornTail && index === lines.length - 1) { this.note(`Ignored torn final audit tail for ${entry.name}; mutations require repair.`); this.writeBlocked = true; continue; }
            throw new Error('invalid audit');
          }
        }
        audit.set(entry.name, events);
      } catch {
        this.note(`Audit for ${entry.name} is unavailable; registry is read-only.`); this.writeBlocked = true;
      }
    }
    return audit;
  }
  private async reconcileAudit(audit: Map<string, z.infer<typeof auditSchema>[]>): Promise<void> {
    if (this.unavailable) throw new JobRegistryError('Detached job audit is unreadable; recovery is required.', 'JobRegistryInvalid');
    for (const [id, events] of audit) {
      const groups = new Map<string, z.infer<typeof auditSchema>[]>();
      for (const event of events) {
        groups.set(event.eventId, [...(groups.get(event.eventId) ?? []), event]);
      }
      for (const [eventId, group] of groups) {
        const first = group[0]!;
        const conflict = group.some((event) => (
          event.revision !== first.revision
          || event.jobId !== first.jobId
          || event.recordHash !== first.recordHash
          || event.state !== first.state
          || event.at !== first.at
          || (event.type === 'prepare' && group.filter((item) => item.type === 'prepare').length > 1)
          || (event.type === 'commit' && group.filter((item) => item.type === 'commit').length > 1)
        ));
        if (conflict) {
          this.writeBlocked = true;
          this.note(`Conflicting audit entries for ${id}/${eventId}; registry is read-only.`);
        }
      }
      if (!this.jobs.has(id) && events.some((event) => event.type === 'prepare')) {
        this.note(`Ignored orphan audit preparation for ${id}; its revision remains consumed.`);
      }
    }
    for (const [id, stored] of this.jobs) {
      const event = auditEntry(stored);
      const matching = audit.get(id)?.filter((item) => item.eventId === event.eventId) ?? [];
      if (matching.some((item) => item.revision !== event.revision || item.jobId !== event.jobId || item.recordHash !== event.recordHash)) {
        this.writeBlocked = true; this.note(`Conflicting audit entries for ${id}; registry is read-only.`); continue;
      }
      if (matching.some((item) => item.type === 'commit')) continue;
      if (matching.some((item) => item.type === 'prepare')) {
        if (this.writeBlocked) {
          this.note(`Audit commit for ${id} remains pending recovery.`);
          continue;
        }
        try {
          await this.appendAudit({ ...event, type: 'commit' });
        } catch {
          this.writeBlocked = true;
          this.note(`Audit recovery append for ${id} failed; registry is read-only.`);
        }
      } else {
        this.writeBlocked = true; this.note(`Job ${id} has no matching audit preparation; registry is read-only.`);
      }
    }
  }
  private mutate<T>(operation: () => Promise<T>): Promise<T> { const result = this.queue.then(operation, operation); this.queue = result.then(() => undefined, () => undefined); return result; }
  private assertReady(): void { if (!this.loaded || this.unavailable) throw new JobRegistryError('Job registry must load successfully before use.', 'JobRegistryNotLoaded'); }
  private assertWritable(): void { this.assertReady(); if (this.writeBlocked) throw new JobRegistryError('Detached job registry is read-only pending audit recovery.', 'JobRegistryInvalid'); }
  private note(message: string): void { this.diagnosticList.push(message); }
}

function terminal(state: DetachedJobState): boolean { return state === 'exited' || state === 'failed' || state === 'stopped' || state === 'lost'; }
function validJobId(value: unknown): asserts value is string { if (!jobIdSchema.safeParse(value).success) throw new JobRegistryError('Invalid detached job id.', 'JobRegistryInvalid'); }
function validTime(value: unknown): value is string { return typeof value === 'string' && value.length > 0 && value.length <= 128 && Number.isFinite(Date.parse(value)); }
function sameCompletion(a: z.infer<typeof completionSchema>, b: z.infer<typeof completionSchema>): boolean { return a.state === b.state && a.reason === b.reason && a.deliveredAt === b.deliveredAt; }
function retirementBinding(stored: StoredJob): string { return createHash('sha256').update(JSON.stringify(encode(stored)), 'utf8').digest('hex'); }
function sameIntent(a: RetirementIntent, b: RetirementIntent): boolean { return a.jobId === b?.jobId && a.revision === b.revision && a.binding === b.binding && a.quarantineName === b.quarantineName && a.createdAt === b.createdAt; }
/** The begin token remains usable after complete durably attaches its removal revision. */
function matchesRetirement(current: RetirementIntent, supplied: RetirementIntent): boolean { return current.jobId === supplied?.jobId && current.binding === supplied.binding && current.quarantineName === supplied.quarantineName && current.createdAt === supplied.createdAt && (supplied.revision === undefined || supplied.revision === current.revision); }
const retirementTempName = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}\.json\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp$/;
function revisionNumber(value: string): number { const number = Number(value); if (!Number.isSafeInteger(number) || number < 1) throw new Error('invalid revision'); return number; }
function checkedNext(value: number): number { if (!Number.isSafeInteger(value) || value >= Number.MAX_SAFE_INTEGER) throw new JobRegistryError('Detached job revision counter exhausted.', 'JobRegistryInvalid'); return value + 1; }
function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
/** Parse strips unknown fields. JSON serialization then permanently excludes secrets/additive private fields. */
function encode(stored: StoredJob): StoredJob { return storedJobSchema.parse(stored); }
function publicJob(stored: StoredJob, recovered = false, overlay?: OutputOverlay): DetachedJob { const parsed = publicJobSchema.parse(stored.job); const { revision: _revision, ...job } = parsed; if (overlay !== undefined) { job.output = overlay.output; if (overlay.updatedAt > job.updatedAt) job.updatedAt = overlay.updatedAt; } if (recovered) { job.control = { canStop: false, canOpenTerminal: false }; if (!terminal(job.state)) { job.state = 'unknown'; job.stale = { since: job.updatedAt, reason: 'process-unverified' }; } } return clone(job) as DetachedJob; }
async function ensureSafeJobDirectory(path: string): Promise<void> { await mkdir(path, { recursive: true }); const stat = await lstat(path); if (!stat.isDirectory() || stat.isSymbolicLink()) throw new JobRegistryError('Unsafe detached job directory.', 'JobRegistryInvalid'); }
async function safeDirectory(path: string): Promise<void> { await mkdir(path, { recursive: true, mode: 0o700 }); const stat = await lstat(path); if (!stat.isDirectory() || stat.isSymbolicLink()) throw new JobRegistryError('Unsafe retirement directory.', 'JobRegistryInvalid'); }
async function safeDirectoryPresent(path: string): Promise<boolean> { try { const stat = await lstat(path); if (!stat.isDirectory() || stat.isSymbolicLink()) throw new JobRegistryError('Unsafe retirement directory.', 'JobRegistryInvalid'); return true; } catch (error: any) { if (error?.code === 'ENOENT') return false; throw error; } }
async function syncDirectory(path: string): Promise<void> { let directory: Awaited<ReturnType<typeof open>> | undefined; try { directory = await open(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW); await directory.sync(); } finally { await directory?.close().catch(() => undefined); } }
async function atomicWrite(path: string, contents: string): Promise<void> { await mkdir(dirname(path), { recursive: true }); const temp = `${path}.${randomUUID()}.tmp`; try { await writeFile(temp, contents, 'utf8'); await rename(temp, path); } catch (error) { await unlink(temp).catch(() => {}); throw error; } }
/** Retirement fences survive power loss before an active directory is hidden. */
async function durableAtomicWrite(path: string, contents: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.${randomUUID()}.tmp`;
  let file: Awaited<ReturnType<typeof open>> | undefined;
  try {
    file = await open(temp, 'wx', 0o600); await file.writeFile(contents, 'utf8'); await file.sync(); await file.close(); file = undefined;
    await rename(temp, path); await syncDirectory(dirname(path));
  } catch (error) { await file?.close().catch(() => undefined); await unlink(temp).catch(() => undefined); throw error; }
}
async function appendAudit(path: string, line: string): Promise<void> { await appendFile(path, line, 'utf8'); }
function auditEntry(stored: StoredJob): Omit<z.infer<typeof auditSchema>, 'type'> { const recordHash = createHash('sha256').update(JSON.stringify(encode(stored)), 'utf8').digest('hex'); return { version: STORE_VERSION, eventId: `${stored.job.jobId}:${stored.job.revision}`, revision: stored.job.revision, jobId: stored.job.jobId, recordHash, state: stored.job.state, at: stored.job.updatedAt }; }
