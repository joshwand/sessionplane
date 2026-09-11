import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { MAX_AGGREGATE_OUTPUT_GRANT_BYTES, MAX_OWNER_OUTPUT_GRANT_BYTES, type OutputGrant } from './job-output-budget.js';

export type ResourceOwner = { jobId: string; kind: 'managed' | 'observed'; identity: string; retainedBytes: number; durableCapBytes: number; verified: boolean; reachable: boolean };
export type ResourceInventory = { complete: boolean; ledgerPresent: boolean; owners: readonly ResourceOwner[] };
export type ResourceLedger = { snapshot(): Promise<{ grants: readonly OutputGrant[]; reservedBytes: number }>; get(ownerId: string): Promise<OutputGrant | undefined>; reserve(request: { ownerId: string; identity: string; bytes: number }): Promise<OutputGrant>; reconcileLegacy(request: { ownerId: string; identity: string; bytes: number }): Promise<OutputGrant>; release(request: { grant: OutputGrant; proof: { kind: 'retired' | 'positively-absent' } }): Promise<void> };
export interface JobResourcePorts { inventory(): Promise<ResourceInventory>; maintain(request: { owner: ResourceOwner; capBytes: number }): Promise<{ durableCapBytes: number; retainedBytes: number }>; ledger: ResourceLedger; newId?: () => string; newNonce?: () => string; }
export class JobResourceError extends Error { constructor(message: string, readonly code: 'Unavailable' | 'Conflict' | 'CapacityExceeded') { super(message); this.name = 'JobResourceError'; } }
export type JobResourceOptions = { faults?: { afterPlanRename?(): void | Promise<void> } };
type PlanEntry = { ownerId: string; jobId: string; identity: string; capBytes: number; phase: 'planned' | 'maintained' | 'granted' };
type Plan = { version: 1; entries: PlanEntry[] };
const MAX_PLAN_BYTES = 64 * 1024;

export class JobResourceService {
  private ready = false; private queue = Promise.resolve();
  constructor(private readonly root: string, private readonly ports: JobResourcePorts, private readonly options: JobResourceOptions = {}) {}

  async initialize(): Promise<void> { await this.serial(async () => { await this.reconcile(); this.ready = true; }); }
  get isReady(): boolean { return this.ready; }

  /** Allocates identifiers and a durable grant before any registry/owner effect. */
  async reserveCapture(request: { kind: 'managed' | 'observed'; logs: boolean; jobId?: string }): Promise<CaptureReservation> {
    const captured = { kind: request.kind, logs: request.logs, jobId: request.jobId ?? (this.ports.newId ?? randomUUID)(), nonce: (this.ports.newNonce ?? randomUUID)() };
    this.validJob(captured.jobId); if (typeof captured.logs !== 'boolean' || (captured.kind !== 'managed' && captured.kind !== 'observed') || !this.ready) throw new JobResourceError('Output resource admission is unavailable.', 'Unavailable');
    return this.serial(async () => {
      const ownerId = ownerIdFor(captured.jobId); const identity = `${captured.kind === 'managed' ? 'managed' : 'observed'}:${captured.nonce}`;
      const grant = await this.ports.ledger.reserve({ ownerId, identity, bytes: captured.logs ? MAX_OWNER_OUTPUT_GRANT_BYTES : 0 });
      return new CaptureReservation(captured.jobId, ownerId, identity, grant, this.ports.ledger);
    });
  }

  private async reconcile(): Promise<void> {
    const inventory = await this.ports.inventory();
    if (!inventory.complete) throw new JobResourceError('Output owner inventory is incomplete.', 'Unavailable');
    const owners = inventory.owners.map((owner) => ({ ...owner }));
    const ids = new Set<string>();
    for (const owner of owners) {
      this.validOwner(owner); const id = ownerIdFor(owner.jobId);
      if (ids.has(id)) throw new JobResourceError('Output owner inventory conflicts.', 'Conflict'); ids.add(id);
    }
    const ledger = await this.ports.ledger.snapshot();
    if (!inventory.ledgerPresent && owners.length === 0) { await this.clearPlan(); return; }
    for (const owner of owners) {
      const grant = ledger.grants.find((candidate) => candidate.ownerId === ownerIdFor(owner.jobId));
      if (grant !== undefined && (grant.identity !== owner.identity || owner.durableCapBytes > grant.bytes || owner.retainedBytes > grant.bytes)) throw new JobResourceError('Existing output grant is inconsistent with its owner.', 'Conflict');
    }
    const missing = owners.filter((owner) => !ledger.grants.some((grant) => grant.ownerId === ownerIdFor(owner.jobId)));
    if (missing.length === 0 && inventory.ledgerPresent) { await this.clearPlan(); return; }
    if (missing.some((owner) => !owner.verified || !owner.reachable)) throw new JobResourceError('A legacy output owner is not safely verifiable.', 'Unavailable');
    const plan = await this.loadPlan();
    const entries = plan?.entries ?? this.plan(missing, ledger.reservedBytes);
    if (entries.some((entry) => !owners.some((owner) => entry.ownerId === ownerIdFor(owner.jobId) && entry.identity === owner.identity)) || missing.some((owner) => !entries.some((entry) => entry.ownerId === ownerIdFor(owner.jobId) && entry.identity === owner.identity))) throw new JobResourceError('Output migration plan does not match inventory.', 'Conflict');
    await this.savePlan({ version: 1, entries });
    for (const entry of entries) {
      const owner = owners.find((candidate) => ownerIdFor(candidate.jobId) === entry.ownerId)!;
      if (entry.phase === 'granted') {
        const grant = await this.ports.ledger.get(entry.ownerId);
        if (!grant || grant.identity !== entry.identity || grant.bytes !== entry.capBytes) throw new JobResourceError('A migrated output grant disappeared.', 'Conflict');
        continue;
      }
      if (entry.phase === 'planned') {
        let proof: { durableCapBytes: number; retainedBytes: number };
        try { proof = await this.ports.maintain({ owner, capBytes: entry.capBytes }); }
        catch { throw new JobResourceError('Legacy output owner maintenance is unavailable.', 'Unavailable'); }
        if (proof.durableCapBytes > entry.capBytes || proof.retainedBytes > entry.capBytes) throw new JobResourceError('Owner did not durably enforce its migration cap.', 'Conflict');
        entry.phase = 'maintained'; await this.savePlan({ version: 1, entries });
      }
      if (entry.phase === 'maintained') { await this.ports.ledger.reconcileLegacy({ ownerId: entry.ownerId, identity: entry.identity, bytes: entry.capBytes }); entry.phase = 'granted'; await this.savePlan({ version: 1, entries }); }
    }
    await this.clearPlan();
  }

  private plan(owners: readonly ResourceOwner[], alreadyReserved: number): PlanEntry[] {
    const remaining = MAX_AGGREGATE_OUTPUT_GRANT_BYTES - alreadyReserved;
    if (remaining < 0) throw new JobResourceError('Existing output grants exceed aggregate capacity.', 'Conflict');
    const share = Math.min(MAX_OWNER_OUTPUT_GRANT_BYTES, Math.floor(remaining / owners.length));
    return [...owners].sort((a, b) => ownerIdFor(a.jobId).localeCompare(ownerIdFor(b.jobId))).map((owner) => ({ ownerId: ownerIdFor(owner.jobId), jobId: owner.jobId, identity: owner.identity, capBytes: share, phase: 'planned' }));
  }
  private validJob(jobId: unknown): asserts jobId is string { if (typeof jobId !== 'string' || jobId.length < 1 || jobId.length > 128) throw new JobResourceError('Invalid output job identity.', 'Conflict'); }
  private validOwner(owner: ResourceOwner): void { this.validJob(owner.jobId); if ((owner.kind !== 'managed' && owner.kind !== 'observed') || typeof owner.identity !== 'string' || owner.identity.length < 1 || owner.identity.length > 512 || !Number.isSafeInteger(owner.retainedBytes) || !Number.isSafeInteger(owner.durableCapBytes) || owner.retainedBytes < 0 || owner.durableCapBytes < 0 || owner.retainedBytes > MAX_OWNER_OUTPUT_GRANT_BYTES || owner.durableCapBytes > MAX_OWNER_OUTPUT_GRANT_BYTES) throw new JobResourceError('Invalid output owner inventory.', 'Conflict'); }
  private path(): string { return join(this.root, 'job-output-migration.json'); }
  private async loadPlan(): Promise<Plan | undefined> { const path = this.path(); try { const info = await lstat(path); if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_PLAN_BYTES) throw new Error(); const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW); let raw: string; try { raw = await file.readFile({ encoding: 'utf8' }); } finally { await file.close(); } const plan = JSON.parse(raw) as Plan; if (plan.version !== 1 || !Array.isArray(plan.entries) || plan.entries.length > 128 || !plan.entries.every((entry) => entry && typeof entry.ownerId === 'string' && typeof entry.jobId === 'string' && typeof entry.identity === 'string' && Number.isSafeInteger(entry.capBytes) && entry.capBytes >= 0 && entry.capBytes <= MAX_OWNER_OUTPUT_GRANT_BYTES && ['planned', 'maintained', 'granted'].includes(entry.phase))) throw new Error(); return plan; } catch (error: any) { if (error?.code === 'ENOENT') return undefined; throw new JobResourceError('Output migration plan is unavailable or corrupt.', 'Unavailable'); } }
  private async savePlan(plan: Plan): Promise<void> { const path = this.path(); const directory = dirname(path); const temporary = `${path}.${randomUUID()}.tmp`; let file; let dir; try { const contents = JSON.stringify(plan); if (Buffer.byteLength(contents) > MAX_PLAN_BYTES) throw new Error(); await mkdir(directory, { recursive: true }); const parent = await lstat(directory); if (!parent.isDirectory() || parent.isSymbolicLink()) throw new Error(); file = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600); await file.writeFile(contents); await file.sync(); await file.close(); file = undefined; await rename(temporary, path); await this.options.faults?.afterPlanRename?.(); dir = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW); await dir.sync(); } catch { await unlink(temporary).catch(() => undefined); throw new JobResourceError('Output migration plan could not be persisted.', 'Unavailable'); } finally { await file?.close().catch(() => undefined); await dir?.close().catch(() => undefined); } }
  private async clearPlan(): Promise<void> { await unlink(this.path()).catch((error: any) => { if (error?.code !== 'ENOENT') throw error; }); }
  private async serial<T>(work: () => Promise<T>): Promise<T> { const previous = this.queue; let release!: () => void; this.queue = new Promise<void>((resolve) => { release = resolve; }); await previous; try { return await work(); } finally { release(); } }
}

export class CaptureReservation {
  private crossed = false;
  constructor(readonly jobId: string, readonly ownerId: string, readonly identity: string, readonly grant: OutputGrant, private readonly ledger: ResourceLedger) {}
  markEffectBoundary(): void { this.crossed = true; }
  get effectBoundary(): 'before-effect' | 'after-effect' { return this.crossed ? 'after-effect' : 'before-effect'; }
  async rollbackProvablyNotStarted(): Promise<void> { if (this.crossed) throw new JobResourceError('Capture effect may have started; its grant remains charged.', 'Conflict'); await this.ledger.release({ grant: this.grant, proof: { kind: 'positively-absent' } }); }
}
export function ownerIdFor(jobId: string): string { return `job:${createHash('sha256').update(jobId).digest('hex')}`; }
