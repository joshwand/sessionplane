import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, opendir, rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { OutputProjection } from './job-output-store.js';
import { JobSessionDeliveryError, type JobMessageReceipt } from './job-session-delivery.js';

export type PreparedSend = { deliveryId: string; text: string; dispatch(): Promise<JobMessageReceipt>; dispose(): void };
export type DeliveryBuild = { text: string; after: string; through: string; ack: boolean; /** Omitted by pre-truncation callers and durable records; defaults false. */ truncation?: boolean };
export type CompletionPurpose = 'completion';
export type ActiveReceipt = { deliveryId: string; createdAt: string; previousReader: string; after: string; through: string; ack: boolean; truncation?: true; payloadHash: string; phase: 'intent' | 'accepted'; purpose?: CompletionPurpose; completionId?: string; evidence?: Pick<JobMessageReceipt, 'itemId' | 'observedAt' | 'provider'> };
type ResolvedReceipt = { deliveryId: string; through: string; resolvedAt: string; outcome: 'acknowledged' | 'accepted-without-ack' | 'superseded-by-explicit-ack' | 'not-dispatched'; truncation?: true; purpose?: CompletionPurpose; completionId?: string; metadataPending?: true };
export type CompletionDeliveryOutcome = { completionId: string; deliveryId: string; through: string; outcome: 'confirmed' | 'uncertain'; evidence?: Pick<JobMessageReceipt, 'itemId' | 'observedAt' | 'provider'> };
type DurableCompletion = CompletionDeliveryOutcome & { resolvedAt: string };
type ReceiptState = { version: 1; jobId: string; sessionId: string; revision: number; active?: ActiveReceipt; lastResolved?: ResolvedReceipt; completion?: DurableCompletion };
const MAX_RECEIPT_BYTES = 64 * 1024;
const MAX_RECEIPTS = 128;
const CRASH_TEMP_NAME = /^[a-f0-9]{64}\.json\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp$/;

export class JobDeliveryReceiptError extends Error {
  constructor(message: string, readonly code: 'Unavailable' | 'Conflict' | 'OutputUnavailable') { super(message); this.name = 'JobDeliveryReceiptError'; }
}
export type ResolvedDeliveryMetadata = { jobId: string; sessionId: string; deliveryId: string; through: string; resolvedAt: string; outcome: 'acknowledged' | 'accepted-without-ack' | 'superseded-by-explicit-ack' | 'not-dispatched'; truncation: boolean; ack: boolean; purpose?: CompletionPurpose; completionId?: string };
export interface DeliveryPorts {
  projection(jobId: string, sessionId: string): Promise<OutputProjection>;
  acknowledge(request: { jobId: string; sessionId: string; through: string; expectedPrevious?: string }): Promise<void>;
  prepare(jobId: string, sessionId: string, text: string): Promise<PreparedSend>;
  /** Recheck mutable output authority after preparation but before intent or provider effect. */
  validatePrepared?(jobId: string): Promise<void>;
  /** Returns negative/equal/positive only for validated, same-generation cursors. */
  compare(jobId: string, left: string, right: string): number;
  /** Called only after the receipt transition is durable; a later layer may persist sampling metadata. */
  onResolved?(receipt: ResolvedDeliveryMetadata): Promise<void>;
  now?: () => Date;
}
export interface JobDeliveryReceiptOptions { faults?: { beforeSave?(phase: 'intent' | 'accepted' | 'resolved'): void | Promise<void>; beforeRetireUnlink?(path: string): void | Promise<void>; beforeRetireDirectorySync?(): void | Promise<void> } }
export type DeliverRequest = { jobId: string; sessionId: string; purpose?: CompletionPurpose; completionId?: string; build(projection: OutputProjection): Promise<DeliveryBuild> | DeliveryBuild };
export type ReconciledDelivery = { deliveryId: string; through: string; evidence?: NonNullable<ActiveReceipt['evidence']> };

/** Durable fence around a provider effect and supervisor-owned reader watermark. */
export class JobDeliveryReceipts {
  private readonly locks = new Map<string, Promise<void>>();
  private readonly admissions = new Set<string>();
  private readonly prepared = new Set<PreparedSend>();
  private readonly retiringJobs = new Set<string>();
  private readonly diagnosticList: string[] = [];
  private newPairWrites = Promise.resolve();
  private disposed = false;
  constructor(private readonly root: string, private readonly ports: DeliveryPorts, private readonly options: JobDeliveryReceiptOptions = {}) {}
  get diagnostics(): readonly string[] { return [...this.diagnosticList]; }

  async deliver(request: DeliverRequest): Promise<(JobMessageReceipt & { through: string }) | ReconciledDelivery | CompletionDeliveryOutcome> {
    if (this.disposed || this.retiringJobs.has(request.jobId)) throw new JobDeliveryReceiptError('Job delivery receipts are unavailable.', 'OutputUnavailable');
    this.validateCompletionRequest(request);
    const key = `${request.jobId}\0${request.sessionId}`;
    if (this.admissions.has(key)) throw new JobDeliveryReceiptError('Concurrent delivery admission conflicted.', 'Conflict');
    this.admissions.add(key);
    try { return await this.serial(request.jobId, request.sessionId, async () => {
      const state = await this.load(request.jobId, request.sessionId);
      if (state.lastResolved?.metadataPending === true && !await this.publishResolved(state)) throw new JobDeliveryReceiptError('Delivery metadata is still pending.', 'OutputUnavailable');
      if (request.purpose === 'completion' && state.completion !== undefined) {
        if (state.completion.completionId !== request.completionId) throw new JobDeliveryReceiptError('A different completion identity is already recorded.', 'Conflict');
        await this.reconcileConfirmedCompletion(state);
        return this.asCompletionOutcome(state.completion);
      }
      if (state.active?.phase === 'intent') {
        const intent = state.active; await this.reconcileState(state);
        if (state.active === undefined) throw new JobDeliveryReceiptError('An explicit acknowledgement superseded an uncertain delivery.', 'Conflict');
        throw new JobDeliveryReceiptError('A job message may have been delivered; it will not be resent.', 'Conflict');
      }
      if (state.active?.phase === 'accepted') {
        const accepted = state.active;
        try { await this.reconcileState(state); } catch (error) { throw this.outputFailure(error); }
        await this.publishResolved(state);
        if (accepted.purpose === request.purpose && request.purpose !== 'completion') return { deliveryId: accepted.deliveryId, through: accepted.through, evidence: accepted.evidence! };
        if (request.purpose === 'completion' && state.completion !== undefined) {
          if (state.completion.completionId !== request.completionId) throw new JobDeliveryReceiptError('A different completion identity is already recorded.', 'Conflict');
          return this.asCompletionOutcome(state.completion);
        }
      }
      if (state.active !== undefined) throw new JobDeliveryReceiptError('A prior accepted message still needs acknowledgement.', 'OutputUnavailable');
      const projection = await this.ports.projection(request.jobId, request.sessionId);
      const built = await request.build(projection);
      this.validateBuild(built, projection);
      let prepared: PreparedSend | undefined;
      try { prepared = await this.ports.prepare(request.jobId, request.sessionId, built.text); }
      catch (error) {
        if (error instanceof JobDeliveryReceiptError) throw error;
        if (error instanceof JobSessionDeliveryError)
          throw new JobDeliveryReceiptError('Sampling target is unavailable.', 'Unavailable');
        throw new JobDeliveryReceiptError('Job delivery preparation is unavailable.', 'OutputUnavailable');
      }
      try {
      if (this.disposed) throw new JobDeliveryReceiptError('Job delivery receipts are unavailable.', 'OutputUnavailable');
      this.prepared.add(prepared);
      this.validateText(prepared.text);
      await this.ports.validatePrepared?.(request.jobId);
      const active: ActiveReceipt = { deliveryId: prepared.deliveryId, createdAt: this.now(), previousReader: projection.readerCursor, after: built.after, through: built.through, ack: built.ack, ...(built.truncation ? { truncation: true as const } : {}), ...(request.purpose === 'completion' ? { purpose: 'completion' as const, completionId: request.completionId! } : {}), payloadHash: hash(prepared.text), phase: 'intent' };
      state.active = active; await this.save(state);
      // The intent write is awaited I/O. Authority can change while it is in
      // flight, but no provider effect has occurred yet, so retire it as a
      // proven non-dispatch instead of turning a stale log into a send fence.
      try {
        if (this.disposed) throw new JobDeliveryReceiptError('Job delivery receipts are unavailable.', 'OutputUnavailable');
        await this.ports.validatePrepared?.(request.jobId);
      } catch (error) {
        delete state.active;
        state.lastResolved = { deliveryId: active.deliveryId, through: active.through, resolvedAt: this.now(), outcome: 'not-dispatched' };
        await this.save(state);
        throw error;
      }
      let receipt: JobMessageReceipt;
      try { receipt = await prepared.dispatch(); }
      catch (error: any) {
        if (error?.dispatched === false) { delete state.active; state.lastResolved = { deliveryId: active.deliveryId, through: active.through, resolvedAt: this.now(), outcome: 'not-dispatched' }; await this.save(state); throw new JobDeliveryReceiptError('Sampling target is unavailable.', 'Unavailable'); }
        if (active.purpose === 'completion') { this.fenceUncertainCompletion(state, active); await this.save(state); }
        throw new JobDeliveryReceiptError('Job message may have been delivered; it will not be resent.', 'Conflict');
      }
      if (receipt.deliveryId !== active.deliveryId || receipt.sessionId !== request.sessionId || receipt.text !== prepared.text || typeof receipt.itemId !== 'string' || !receipt.itemId || receipt.itemId.length > 512 || (receipt.provider !== 'claude' && receipt.provider !== 'codex') || typeof receipt.observedAt !== 'string' || !Number.isFinite(Date.parse(receipt.observedAt))) {
        if (active.purpose === 'completion') { this.fenceUncertainCompletion(state, active); await this.save(state); }
        throw new JobDeliveryReceiptError('Authoritative delivery receipt is invalid.', 'Conflict');
      }
      active.phase = 'accepted'; active.evidence = { itemId: receipt.itemId, observedAt: receipt.observedAt, provider: receipt.provider };
      if (active.purpose === 'completion') state.completion = { completionId: active.completionId!, deliveryId: active.deliveryId, through: active.through, outcome: 'confirmed', evidence: active.evidence, resolvedAt: this.now() };
      await this.save(state);
      try { await this.reconcileState(state); } catch (error) { throw this.outputFailure(error); }
      await this.publishResolved(state);
      return { ...receipt, through: active.through };
      } finally { this.prepared.delete(prepared); prepared.dispose(); }
    }); } finally { this.admissions.delete(key); }
  }

  /** Returns the one durable completion outcome for this job/session and identity. */
  async completionOutcome(jobId: string, sessionId: string, completionId: string): Promise<CompletionDeliveryOutcome | undefined> {
    this.assertOpen(jobId); this.validateCompletionId(completionId);
    return this.serial(jobId, sessionId, async () => {
      const state = await this.load(jobId, sessionId);
      if (state.completion === undefined && state.active?.purpose === 'completion') {
        if (state.active.phase === 'intent') { this.fenceUncertainCompletion(state, state.active); await this.save(state); }
        else { state.completion = { completionId: state.active.completionId!, deliveryId: state.active.deliveryId, through: state.active.through, outcome: 'confirmed', evidence: state.active.evidence!, resolvedAt: this.now() }; await this.save(state); }
      }
      if (state.completion === undefined) return undefined;
      if (state.completion.completionId !== completionId) throw new JobDeliveryReceiptError('A different completion identity is already recorded.', 'Conflict');
      await this.reconcileConfirmedCompletion(state);
      return this.asCompletionOutcome(state.completion);
    });
  }

  /** Cancels every prepared observable lease during daemon shutdown. */
  dispose(): void { this.disposed = true; for (const prepared of this.prepared) prepared.dispose(); this.prepared.clear(); }

  async reconcile(jobId: string, sessionId: string): Promise<void> { this.assertOpen(jobId); await this.serial(jobId, sessionId, async () => { this.assertOpen(jobId); const state = await this.load(jobId, sessionId); try { await this.reconcileState(state); } catch (error) { throw this.outputFailure(error); } await this.publishResolved(state); }); }
  /** Permanently fences one expired job and waits all prepared/dispatch work. */
  async quiesceJob(jobId: string): Promise<void> {
    this.retiringJobs.add(jobId);
    await Promise.all([...this.locks.entries()].filter(([key]) => key.startsWith(`${jobId}\0`)).map(([, pending]) => pending));
  }
  /** Removes this job's receipts only after `quiesceJob` has fenced it and every directory entry has validated; any corrupt entry aborts before any unlink. */
  async retireJob(jobId: string): Promise<void> {
    await this.quiesceJob(jobId);
    const directory = join(this.root, 'delivery-receipts'); let dir: Awaited<ReturnType<typeof opendir>> | undefined; let directoryPresent = true; let removed = false; const matching: string[] = [];
    try { const info = await lstat(directory); if (!info.isDirectory() || info.isSymbolicLink()) throw new JobDeliveryReceiptError('Delivery receipt directory is invalid.', 'OutputUnavailable'); dir = await opendir(directory); let seen = 0;
      for await (const entry of dir) { if (++seen > MAX_RECEIPTS * 2) throw new JobDeliveryReceiptError('Delivery receipt inventory exceeds its bound.', 'OutputUnavailable'); if (await this.isCrashTemp(directory, entry)) continue; if (!entry.isFile() || entry.isSymbolicLink() || !/^[a-f0-9]{64}\.json$/.test(entry.name)) { this.note(`Preserved unsafe receipt entry ${entry.name}.`); throw new JobDeliveryReceiptError('Receipt ownership cannot be established.', 'OutputUnavailable'); } const path = join(directory, entry.name); let state: ReceiptState; try { state = await this.readReceipt(path); } catch { this.note(`Preserved invalid receipt ${entry.name}.`); throw new JobDeliveryReceiptError('Receipt ownership cannot be established.', 'OutputUnavailable'); } if (entry.name !== `${hash(`${state.jobId}\0${state.sessionId}`)}.json`) { this.note(`Preserved foreign receipt ${entry.name}.`); continue; } if (state.jobId === jobId) matching.push(path); }
      for (const path of matching) { await this.options.faults?.beforeRetireUnlink?.(path); await unlink(path); removed = true; }
    } catch (error: any) { if (error?.code === 'ENOENT') directoryPresent = false; else { const detail = error instanceof Error ? error.message : String(error); this.note(`Receipt retirement failed: ${detail}`); throw error instanceof JobDeliveryReceiptError ? error : new JobDeliveryReceiptError(`Delivery receipt retirement is unavailable: ${detail}`, 'OutputUnavailable'); } }
    finally { await dir?.close().catch(() => undefined); }
    if (directoryPresent) { await this.options.faults?.beforeRetireDirectorySync?.(); const handle = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW); try { await handle.sync(); } finally { await handle.close(); } }
  }
  /** Bounded durable inventory for startup reconciliation; it never dispatches. */
  async recoverable(): Promise<Array<{ jobId: string; sessionId: string }>> {
    const directory = join(this.root, 'delivery-receipts'); let dir;
    try {
      const info = await lstat(directory);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new JobDeliveryReceiptError('Delivery receipt directory is invalid.', 'OutputUnavailable');
      dir = await opendir(directory);
      const result: Array<{ jobId: string; sessionId: string }> = []; let seen = 0; let receipts = 0;
      for (let entry = await dir.read(); entry !== null; entry = await dir.read()) {
        if (++seen > MAX_RECEIPTS * 2) throw new JobDeliveryReceiptError('Delivery receipt inventory exceeds its bound.', 'OutputUnavailable');
        // Atomic-write debris has never become a receipt and is safe to ignore.
        if (await this.isCrashTemp(directory, entry)) continue;
        if (!entry.isFile() || !/^[a-f0-9]{64}\.json$/.test(entry.name)) throw new JobDeliveryReceiptError('Delivery receipt inventory is invalid.', 'OutputUnavailable');
        if (++receipts > MAX_RECEIPTS) throw new JobDeliveryReceiptError('Delivery receipt inventory exceeds its bound.', 'OutputUnavailable');
        const path = join(directory, entry.name); const fileInfo = await lstat(path);
        if (!fileInfo.isFile() || fileInfo.isSymbolicLink() || fileInfo.size > MAX_RECEIPT_BYTES) throw new JobDeliveryReceiptError('Delivery receipt is invalid.', 'OutputUnavailable');
        const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW); let raw: string;
        try { raw = await file.readFile({ encoding: 'utf8' }); } finally { await file.close(); }
        const value: unknown = JSON.parse(raw); const identity = value as { jobId?: unknown; sessionId?: unknown };
        if (typeof identity?.jobId !== 'string' || typeof identity.sessionId !== 'string') throw new JobDeliveryReceiptError('Delivery receipt is invalid.', 'OutputUnavailable');
        const state = this.validate(value, identity.jobId, identity.sessionId);
        if (entry.name !== `${hash(`${state.jobId}\0${state.sessionId}`)}.json`) throw new JobDeliveryReceiptError('Delivery receipt identity is invalid.', 'OutputUnavailable');
        if (state.active?.phase === 'accepted' || state.lastResolved?.metadataPending === true) result.push({ jobId: state.jobId, sessionId: state.sessionId });
      }
      return result;
    } catch (error: any) { if (error?.code === 'ENOENT') return []; throw error instanceof JobDeliveryReceiptError ? error : new JobDeliveryReceiptError('Delivery receipt inventory is unavailable or corrupt.', 'OutputUnavailable'); }
    finally { await dir?.close().catch(() => undefined); }
  }
  async acknowledgeExplicit(request: { jobId: string; sessionId: string; through: string; expectedPrevious?: string }): Promise<void> {
    this.assertOpen(request.jobId);
    await this.serial(request.jobId, request.sessionId, async () => {
      const state = await this.load(request.jobId, request.sessionId);
      await this.ports.acknowledge(request);
      if (state.active === undefined) return;
      const projection = await this.ports.projection(request.jobId, request.sessionId);
      if (this.compare(request.jobId, projection.readerCursor, state.active.through) >= 0) {
        if (state.active.purpose === 'completion') return;
        state.lastResolved = { deliveryId: state.active.deliveryId, through: state.active.through, resolvedAt: this.now(), outcome: 'superseded-by-explicit-ack', ...(state.active.truncation ? { truncation: true as const } : {}), metadataPending: true };
        delete state.active; await this.save(state); await this.publishResolved(state);
      }
    });
  }

  private async reconcileState(state: ReceiptState): Promise<void> {
    const active = state.active; if (active === undefined) return;
    if (active.phase === 'intent') {
      if (active.purpose === 'completion') throw new JobDeliveryReceiptError('A completion message may have been delivered; it will not be resent.', 'Conflict');
      const projection = await this.ports.projection(state.jobId, state.sessionId);
      if (this.compare(state.jobId, projection.readerCursor, active.through) >= 0 && this.compare(state.jobId, projection.readerCursor, active.previousReader) > 0) {
        state.lastResolved = { deliveryId: active.deliveryId, through: active.through, resolvedAt: this.now(), outcome: 'superseded-by-explicit-ack', ...(active.truncation ? { truncation: true as const } : {}), metadataPending: true };
        delete state.active; await this.save(state); return;
      }
      throw new JobDeliveryReceiptError('A job message may have been delivered; it will not be resent.', 'Conflict');
    }
    if (!active.ack) { state.lastResolved = { deliveryId: active.deliveryId, through: active.through, resolvedAt: this.now(), outcome: 'accepted-without-ack', ...(active.truncation ? { truncation: true as const } : {}), ...(active.purpose ? { purpose: active.purpose, completionId: active.completionId! } : {}), metadataPending: true }; delete state.active; await this.save(state); return; }
    const projection = await this.ports.projection(state.jobId, state.sessionId);
    const currentVsThrough = this.compare(state.jobId, projection.readerCursor, active.through);
    if (currentVsThrough < 0) {
      if (this.compare(state.jobId, projection.readerCursor, active.previousReader) < 0) throw new JobDeliveryReceiptError('Reader cursor generation changed.', 'Conflict');
      await this.ports.acknowledge({ jobId: state.jobId, sessionId: state.sessionId, through: active.through, expectedPrevious: projection.readerCursor });
    }
    state.lastResolved = { deliveryId: active.deliveryId, through: active.through, resolvedAt: this.now(), outcome: 'acknowledged', ...(active.truncation ? { truncation: true as const } : {}), ...(active.purpose ? { purpose: active.purpose, completionId: active.completionId! } : {}), metadataPending: true };
    delete state.active; await this.save(state);
  }
  private async publishResolved(state: ReceiptState): Promise<boolean> {
    if (state.lastResolved === undefined || state.lastResolved.metadataPending !== true || this.ports.onResolved === undefined) return true;
    try { await this.ports.onResolved({ jobId: state.jobId, sessionId: state.sessionId, ...state.lastResolved, truncation: state.lastResolved.truncation === true, ack: state.lastResolved.outcome === 'acknowledged' }); delete state.lastResolved.metadataPending; await this.save(state); return true; }
    catch { return false; }
  }
  private outputFailure(error: unknown): JobDeliveryReceiptError { return error instanceof JobDeliveryReceiptError ? error : new JobDeliveryReceiptError('Output acknowledgement is unavailable.', 'OutputUnavailable'); }

  private async load(jobId: string, sessionId: string): Promise<ReceiptState> {
    const path = this.path(jobId, sessionId);
    try {
      const parent = await lstat(dirname(path));
      if (!parent.isDirectory() || parent.isSymbolicLink()) throw new JobDeliveryReceiptError('Delivery receipt directory is invalid.', 'OutputUnavailable');
      const info = await lstat(path);
      if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_RECEIPT_BYTES) throw new JobDeliveryReceiptError('Delivery receipt is invalid.', 'OutputUnavailable');
      const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
      let raw: string;
      try { raw = await file.readFile({ encoding: 'utf8' }); } finally { await file.close(); }
      const value = JSON.parse(raw);
      return this.validate(value, jobId, sessionId);
    }
    catch (error: any) { if (error?.code === 'ENOENT') return { version: 1, jobId, sessionId, revision: 0 }; if (error instanceof JobDeliveryReceiptError) throw error; throw new JobDeliveryReceiptError('Delivery receipt is unavailable or corrupt.', 'OutputUnavailable'); }
  }
  private async readReceipt(path: string): Promise<ReceiptState> { const info = await lstat(path); if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_RECEIPT_BYTES) throw new Error(); const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW); try { const value = JSON.parse(await file.readFile({ encoding: 'utf8' })); const identity = value as { jobId?: unknown; sessionId?: unknown }; if (typeof identity.jobId !== 'string' || typeof identity.sessionId !== 'string') throw new Error(); return this.validate(value, identity.jobId, identity.sessionId); } finally { await file.close(); } }
  private async save(state: ReceiptState): Promise<void> {
    if (state.revision !== 0) return this.saveInner(state);
    const prior = this.newPairWrites; let release!: () => void;
    this.newPairWrites = new Promise<void>((resolve) => { release = resolve; });
    await prior;
    try { await this.assertNewPairCapacity(); await this.saveInner(state); } finally { release(); }
  }
  private async saveInner(state: ReceiptState): Promise<void> {
    const path = this.path(state.jobId, state.sessionId); const directory = dirname(path); const temp = `${path}.${randomUUID()}.tmp`; let file; let dir;
    try { await this.options.faults?.beforeSave?.(state.active?.phase ?? 'resolved'); state.revision++; await mkdir(directory, { recursive: true }); const info = await lstat(directory); if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('unsafe receipt directory'); file = await open(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600); await file.writeFile(JSON.stringify(state)); await file.sync(); await file.close(); file = undefined; await rename(temp, path); dir = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW); await dir.sync(); }
    catch { await unlink(temp).catch(() => undefined); throw new JobDeliveryReceiptError('Delivery receipt could not be persisted.', 'OutputUnavailable'); }
    finally { await file?.close().catch(() => undefined); await dir?.close().catch(() => undefined); }
  }
  private async assertNewPairCapacity(): Promise<void> {
    const directory = join(this.root, 'delivery-receipts'); let dir;
    try {
      dir = await opendir(directory); let seen = 0; let receipts = 0;
      for (let entry = await dir.read(); entry !== null; entry = await dir.read()) {
        if (++seen > MAX_RECEIPTS * 2) throw new JobDeliveryReceiptError('Delivery receipt inventory exceeds its bound.', 'OutputUnavailable');
        if (await this.isCrashTemp(directory, entry)) continue;
        if (!entry.isFile() || !/^[a-f0-9]{64}\.json$/.test(entry.name)) throw new JobDeliveryReceiptError('Delivery receipt inventory is invalid.', 'OutputUnavailable');
        if (++receipts >= MAX_RECEIPTS) throw new JobDeliveryReceiptError('Delivery receipt inventory exceeds its bound.', 'OutputUnavailable');
      }
    } catch (error: any) { if (error?.code !== 'ENOENT') throw error; }
    finally { await dir?.close().catch(() => undefined); }
  }
  private validate(value: unknown, jobId: string, sessionId: string): ReceiptState {
    const s = value as ReceiptState;
    const text = (v: unknown, max = 4096) => typeof v === 'string' && v.length > 0 && v.length <= max;
    const outcome = (v: unknown) => v === 'acknowledged' || v === 'accepted-without-ack' || v === 'superseded-by-explicit-ack' || v === 'not-dispatched';
    if (!s || typeof s !== 'object' || s.version !== 1 || !text(s.jobId, 128) || !text(s.sessionId, 512) || s.jobId !== jobId || s.sessionId !== sessionId || !Number.isSafeInteger(s.revision) || s.revision < 0) throw new JobDeliveryReceiptError('Delivery receipt is invalid.', 'OutputUnavailable');
    if (s.active !== undefined) {
      const a = s.active;
      if (!a || typeof a !== 'object' || !text(a.deliveryId, 128) || !text(a.createdAt, 64) || !text(a.previousReader) || !text(a.after) || !text(a.through) || typeof a.ack !== 'boolean' || !/^[a-f0-9]{64}$/.test(a.payloadHash) || (a.phase !== 'intent' && a.phase !== 'accepted') || (a.purpose !== undefined && a.purpose !== 'completion') || ((a.purpose === 'completion') !== (a.completionId !== undefined)) || (a.completionId !== undefined && !text(a.completionId, 128)) || (a.phase === 'accepted' && (!a.evidence || !text(a.evidence.itemId, 512) || !text(a.evidence.observedAt, 64) || (a.evidence.provider !== 'claude' && a.evidence.provider !== 'codex')))) throw new JobDeliveryReceiptError('Delivery receipt is invalid.', 'OutputUnavailable');
    }
    if (s.active !== undefined && s.active.truncation !== undefined && s.active.truncation !== true) throw new JobDeliveryReceiptError('Delivery receipt is invalid.', 'OutputUnavailable');
    if (s.lastResolved !== undefined && (!s.lastResolved || !text(s.lastResolved.deliveryId, 128) || !text(s.lastResolved.through) || !text(s.lastResolved.resolvedAt, 64) || !outcome(s.lastResolved.outcome) || (s.lastResolved.truncation !== undefined && s.lastResolved.truncation !== true) || (s.lastResolved.purpose !== undefined && s.lastResolved.purpose !== 'completion') || ((s.lastResolved.purpose === 'completion') !== (s.lastResolved.completionId !== undefined)) || (s.lastResolved.completionId !== undefined && !text(s.lastResolved.completionId, 128)) || (s.lastResolved.metadataPending !== undefined && s.lastResolved.metadataPending !== true))) throw new JobDeliveryReceiptError('Delivery receipt is invalid.', 'OutputUnavailable');
    if (s.completion !== undefined && (!s.completion || !text(s.completion.completionId, 128) || !text(s.completion.deliveryId, 128) || !text(s.completion.through) || !text(s.completion.resolvedAt, 64) || (s.completion.outcome !== 'confirmed' && s.completion.outcome !== 'uncertain') || (s.completion.outcome === 'confirmed' && (!s.completion.evidence || !text(s.completion.evidence.itemId, 512) || !text(s.completion.evidence.observedAt, 64) || (s.completion.evidence.provider !== 'claude' && s.completion.evidence.provider !== 'codex'))))) throw new JobDeliveryReceiptError('Delivery receipt is invalid.', 'OutputUnavailable');
    return s;
  }
  private validateCompletionRequest(request: DeliverRequest): void {
    if ((request.purpose === 'completion') !== (request.completionId !== undefined) || (request.purpose !== undefined && request.purpose !== 'completion')) throw new JobDeliveryReceiptError('Completion delivery identity is invalid.', 'OutputUnavailable');
    if (request.completionId !== undefined) this.validateCompletionId(request.completionId);
  }
  private validateCompletionId(completionId: unknown): asserts completionId is string { if (typeof completionId !== 'string' || completionId.length === 0 || completionId.length > 128) throw new JobDeliveryReceiptError('Completion delivery identity is invalid.', 'OutputUnavailable'); }
  private asCompletionOutcome(completion: DurableCompletion): CompletionDeliveryOutcome { const { resolvedAt: _resolvedAt, ...outcome } = completion; return outcome; }
  private fenceUncertainCompletion(state: ReceiptState, active: ActiveReceipt): void {
    state.completion = { completionId: active.completionId!, deliveryId: active.deliveryId, through: active.through, outcome: 'uncertain', resolvedAt: this.now() };
    delete state.active;
  }
  /** Completion acceptance is durable independently of output acknowledgement; retry it opportunistically. */
  private async reconcileConfirmedCompletion(state: ReceiptState): Promise<void> {
    if (state.active?.purpose !== 'completion' || state.active.phase !== 'accepted') return;
    try { await this.reconcileState(state); await this.publishResolved(state); } catch { /* The confirmed marker remains queryable and recovery will retry the watermark. */ }
  }
  private validateBuild(value: DeliveryBuild, projection: OutputProjection): void { this.validateText(value?.text); if (!value || typeof value.after !== 'string' || !value.after || typeof value.through !== 'string' || !value.through || typeof value.ack !== 'boolean' || (value.truncation !== undefined && typeof value.truncation !== 'boolean') || this.compare(projection.jobId, value.after, value.through) > 0 || this.compare(projection.jobId, value.through, projection.endCursor) > 0) throw new JobDeliveryReceiptError('Delivery payload is invalid.', 'OutputUnavailable'); }
  /** A matching regular, bounded temp is the only safe atomic-write debris to ignore. */
  private async isCrashTemp(directory: string, entry: import('node:fs').Dirent): Promise<boolean> {
    if (!CRASH_TEMP_NAME.test(entry.name)) return false;
    const info = await lstat(join(directory, entry.name));
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_RECEIPT_BYTES)
      throw new JobDeliveryReceiptError('Delivery receipt inventory is invalid.', 'OutputUnavailable');
    return true;
  }
  private validateText(text: unknown): asserts text is string { if (typeof text !== 'string' || !text || Buffer.byteLength(text) > 32 * 1024 || text.split('\n').length > 400) throw new JobDeliveryReceiptError('Delivery payload is invalid.', 'OutputUnavailable'); }
  private compare(jobId: string, a: string, b: string): number { try { const result = this.ports.compare(jobId, a, b); if (!Number.isFinite(result)) throw new Error(); return Math.sign(result); } catch { throw new JobDeliveryReceiptError('Reader cursor is invalid.', 'Conflict'); } }
  private assertOpen(jobId: string): void { if (this.disposed || this.retiringJobs.has(jobId)) throw new JobDeliveryReceiptError('Job delivery receipts are unavailable.', 'OutputUnavailable'); }
  private note(message: string): void { if (this.diagnosticList.length < 128) this.diagnosticList.push(message); }
  private path(jobId: string, sessionId: string): string { return join(this.root, 'delivery-receipts', `${hash(`${jobId}\0${sessionId}`)}.json`); }
  private now(): string { return (this.ports.now ?? (() => new Date()))().toISOString(); }
  private async serial<T>(jobId: string, sessionId: string, work: () => Promise<T>): Promise<T> { const key = `${jobId}\0${sessionId}`; const previous = this.locks.get(key) ?? Promise.resolve(); let release!: () => void; const current = new Promise<void>((resolve) => { release = resolve; }); this.locks.set(key, current); await previous; try { return await work(); } finally { release(); if (this.locks.get(key) === current) this.locks.delete(key); } }
}
function hash(text: string): string { return createHash('sha256').update(text).digest('hex'); }
