// Durable metadata for detached process jobs. This owns no process handles,
// output bytes, readers, RPC handlers, or provider-store access.
import { appendFile, lstat, mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';

import type { DetachedJob, DetachedJobKind, DetachedJobOwnership, DetachedJobProvenance, DetachedJobState, TaskRef } from '@vsagent/protocol';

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
const stateSchema = z.enum(['starting', 'running', 'stopping', 'exited', 'failed', 'stopped', 'lost', 'unknown']);
const publicJobSchema = z.object({
  jobId: jobIdSchema, kind: z.enum(['shell', 'watcher', 'adopted-process']), ownership: z.enum(['managed', 'observed']), label: text(512), command: commandSchema.optional(), cwd: text(4_096).optional(), createdAt: text(128), updatedAt: text(128), startedAt: text(128).optional(), finishedAt: text(128).optional(), provenance: provenanceSchema, process: processSchema.optional(), state: stateSchema, exit: z.object({ code: z.number().int().optional(), signal: text(128).optional(), reason: z.string().max(4_096).optional() }).optional(), control: z.object({ canStop: z.boolean(), canOpenTerminal: z.boolean() }), output: outputSchema, sampling: samplingSchema, stale: z.object({ since: text(128), reason: z.enum(['daemon-disconnected', 'process-unverified', 'store-error']) }).optional(), revision: z.string().regex(/^\d+$/),
});
const adoptionSchema = z.object({ adoptedAt: text(128), suppliedPid: z.number().int().positive(), verifiedProcStart: text(512), userConfirmed: z.boolean() });
const storedJobSchema = z.object({ version: z.number().int(), job: publicJobSchema, creation: z.object({ daemonBuild: text(512), schemaVersion: z.number().int().positive(), adoption: adoptionSchema.optional() }) });
const outputOverlaySchema = z.object({ version: z.literal(STORE_VERSION), revision: z.string().regex(/^\d+$/), updatedAt: text(128), output: outputSchema });
const highwaterSchema = z.object({ version: z.literal(STORE_VERSION), nextRevision: z.number().int().positive() });
const auditSchema = z.object({ version: z.literal(STORE_VERSION), type: z.enum(['prepare', 'commit']), eventId: text(128), revision: z.string().regex(/^\d+$/), jobId: jobIdSchema, recordHash: text(128), state: stateSchema, at: text(128) });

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
}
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
  private readonly jobs = new Map<string, StoredJob>();
  private readonly outputOverlays = new Map<string, OutputOverlay>();
  private readonly recovered = new Set<string>();
  private readonly reservedIds = new Set<string>();
  private queue = Promise.resolve();
  private loaded = false;
  private loading = false;
  private unavailable = false;
  private writeBlocked = false;
  private nextRevision = 1;
  private diagnosticList: string[] = [];

  constructor(vsagentDir: string, options: JobRegistryOptions = {}) {
    this.root = jobRegistryDirectory(vsagentDir); this.now = options.now ?? (() => new Date()); this.newId = options.newId ?? randomUUID;
    this.daemonBuild = options.daemonBuild ?? 'unknown'; this.validator = options.provenanceValidator; this.persist = options.persist ?? atomicWrite; this.auditAppend = options.appendAudit ?? appendAudit;
  }

  get diagnostics(): readonly string[] { return [...this.diagnosticList]; }

  async load(): Promise<void> {
    if (this.loaded || this.loading || this.unavailable) throw new JobRegistryError('Job registry may only be loaded once.', 'JobRegistryNotLoaded');
    this.loading = true; this.jobs.clear(); this.reservedIds.clear(); this.diagnosticList = [];
    await this.assertSafeRoot(false);
    let entries: import('node:fs').Dirent[];
    try { entries = await readdir(this.root, { withFileTypes: true, encoding: 'utf8' }); } catch (error: any) { if (error?.code === 'ENOENT') { this.loaded = true; this.loading = false; return; } this.loading = false; throw error; }
    const highwater = await this.loadHighwater();
    if (highwater === 1 && entries.some((entry) => entry.isDirectory() && !entry.isSymbolicLink() && jobIdSchema.safeParse(entry.name).success)) { this.writeBlocked = true; this.note('Revision fence is missing with existing job records; recovery is required.'); }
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
    this.nextRevision = Math.max(highwater, checkedNext(maxRevision));
    await this.reconcileAudit(audit); this.loaded = true; this.loading = false;
  }

  list(): { jobs: DetachedJob[]; snapshotRevision: string } { this.assertReady(); return { jobs: [...this.jobs.entries()].map(([id, job]) => publicJob(job, this.recovered.has(id), this.outputOverlays.get(id))), snapshotRevision: String(this.nextRevision - 1) }; }
  get(jobId: string): DetachedJob | undefined { this.assertReady(); return this.jobs.has(jobId) ? publicJob(this.jobs.get(jobId)!, this.recovered.has(jobId), this.outputOverlays.get(jobId)) : undefined; }

  async create(input: CreateJobInput): Promise<DetachedJob> {
    const captured = clone(input); return this.mutate(async () => {
      this.assertWritable();
      if (this.jobs.size >= MAX_RETAINED_JOBS) throw new JobRegistryError('Detached job retention limit reached.', 'JobRegistryLimitExceeded');
      const jobId = captured.jobId ?? this.newId(); if (!jobIdSchema.safeParse(jobId).success || this.reservedIds.has(jobId)) throw new JobRegistryError('Invalid or duplicate detached job id.', 'JobRegistryInvalid');
      await this.validateProvenance(captured.provenance);
      const at = this.now().toISOString(); const state = captured.state ?? 'starting'; const revision = String(await this.reserveRevision());
      const job = publicJobSchema.parse({ jobId, kind: captured.kind, ownership: captured.ownership, label: captured.label, command: captured.command, cwd: captured.cwd, createdAt: at, updatedAt: at, startedAt: state === 'running' ? at : undefined, finishedAt: terminal(state) ? at : undefined, provenance: captured.provenance, process: captured.process, state, control: { canStop: false, canOpenTerminal: false }, output: { startCursor: 'g0:0', endCursor: 'g0:0', retainedBytes: 0, unreadBytes: 0 }, sampling: { mode: 'off', sampledCursor: 'g0:0' }, revision });
      const stored = storedJobSchema.parse({ version: STORE_VERSION, job, creation: { daemonBuild: this.daemonBuild, schemaVersion: STORE_VERSION, adoption: captured.adoption } });
      const auditPending = await this.commit(stored); this.jobs.set(jobId, stored); this.reservedIds.add(jobId); if (auditPending) this.note(`Job ${jobId} metadata committed; audit commit is pending recovery.`); return publicJob(stored);
    });
  }

  async recordLifecycle(jobId: string, update: LifecycleUpdate): Promise<DetachedJob> {
    const captured = clone(update); return this.mutate(async () => {
      this.assertWritable();
      const previous = this.jobs.get(jobId); if (!previous) throw new JobRegistryError('Detached job not found.', 'JobRegistryNotFound');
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
      const previous = this.jobs.get(jobId); if (!previous) throw new JobRegistryError('Detached job not found.', 'JobRegistryNotFound');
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
      const previous = this.jobs.get(jobId); if (!previous) throw new JobRegistryError('Detached job not found.', 'JobRegistryNotFound');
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

  private async validateProvenance(provenance: DetachedJobProvenance): Promise<void> {
    const parsed = provenanceSchema.safeParse(provenance); if (!parsed.success) throw new JobRegistryError('Invalid detached job provenance.', 'JobRegistryProvenanceInvalid');
    const task = parsed.data.task; if (!task) return;
    if (!parsed.data.sessionId || parsed.data.sessionId !== task.rootSessionId || !this.validator || !await this.validator.hasTask(task.rootSessionId, task)) throw new JobRegistryError('Detached job task provenance is not a canonical task in its named root session.', 'JobRegistryProvenanceInvalid');
  }
  private async write(stored: StoredJob): Promise<void> { await this.assertSafeRoot(true); const path = jobRecordPath(dirname(this.root), stored.job.jobId); await ensureSafeJobDirectory(dirname(path)); const contents = JSON.stringify(encode(stored)); if (Buffer.byteLength(contents, 'utf8') > MAX_RECORD_BYTES) throw new JobRegistryError('Detached job metadata exceeds the durable record limit.', 'JobRegistryInvalid'); await this.persist(path, contents); }
  private async reserveRevision(): Promise<number> { await this.assertSafeRoot(true); const revision = this.nextRevision; const next = checkedNext(revision); await atomicWrite(this.highwaterPath(), JSON.stringify({ version: STORE_VERSION, nextRevision: next })); this.nextRevision = next; return revision; }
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
function revisionNumber(value: string): number { const number = Number(value); if (!Number.isSafeInteger(number) || number < 1) throw new Error('invalid revision'); return number; }
function checkedNext(value: number): number { if (!Number.isSafeInteger(value) || value >= Number.MAX_SAFE_INTEGER) throw new JobRegistryError('Detached job revision counter exhausted.', 'JobRegistryInvalid'); return value + 1; }
function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
/** Parse strips unknown fields. JSON serialization then permanently excludes secrets/additive private fields. */
function encode(stored: StoredJob): StoredJob { return storedJobSchema.parse(stored); }
function publicJob(stored: StoredJob, recovered = false, overlay?: OutputOverlay): DetachedJob { const parsed = publicJobSchema.parse(stored.job); const { revision: _revision, ...job } = parsed; if (overlay !== undefined) { job.output = overlay.output; if (overlay.updatedAt > job.updatedAt) job.updatedAt = overlay.updatedAt; } if (recovered) { job.control = { canStop: false, canOpenTerminal: false }; if (!terminal(job.state)) { job.state = 'unknown'; job.stale = { since: job.updatedAt, reason: 'process-unverified' }; } } return clone(job) as DetachedJob; }
async function ensureSafeJobDirectory(path: string): Promise<void> { await mkdir(path, { recursive: true }); const stat = await lstat(path); if (!stat.isDirectory() || stat.isSymbolicLink()) throw new JobRegistryError('Unsafe detached job directory.', 'JobRegistryInvalid'); }
async function atomicWrite(path: string, contents: string): Promise<void> { await mkdir(dirname(path), { recursive: true }); const temp = `${path}.${randomUUID()}.tmp`; try { await writeFile(temp, contents, 'utf8'); await rename(temp, path); } catch (error) { await unlink(temp).catch(() => {}); throw error; } }
async function appendAudit(path: string, line: string): Promise<void> { await appendFile(path, line, 'utf8'); }
function auditEntry(stored: StoredJob): Omit<z.infer<typeof auditSchema>, 'type'> { const recordHash = createHash('sha256').update(JSON.stringify(encode(stored)), 'utf8').digest('hex'); return { version: STORE_VERSION, eventId: `${stored.job.jobId}:${stored.job.revision}`, revision: stored.job.revision, jobId: stored.job.jobId, recordHash, state: stored.job.state, at: stored.job.updatedAt }; }
