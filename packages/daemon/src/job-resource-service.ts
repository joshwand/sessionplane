import { createHash, randomBytes, randomUUID } from 'node:crypto';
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

  async initialize(): Promise<void> { this.ready = false; await this.serial(async () => { await this.reconcile(); this.ready = true; }); }
  get isReady(): boolean { return this.ready; }

  /** Allocates identifiers and a durable grant before any registry/owner effect. */
  async reserveCapture(request: { kind: 'managed' | 'observed'; logs: boolean; jobId?: string }): Promise<CaptureReservation> {
    const captured = { kind: request.kind, logs: request.logs, jobId: request.jobId ?? (this.ports.newId ?? randomUUID)(), nonce: (this.ports.newNonce ?? (() => randomBytes(32).toString('base64url')))() };
    this.validJob(captured.jobId); if (typeof captured.nonce !== 'string' || !/^[A-Za-z0-9_-]{40,}$/.test(captured.nonce) || typeof captured.logs !== 'boolean' || (captured.kind !== 'managed' && captured.kind !== 'observed') || !this.ready) throw new JobResourceError('Output resource admission is unavailable.', 'Unavailable');
    return this.serial(async () => {
      if (!this.ready) throw new JobResourceError('Output resource admission is unavailable.', 'Unavailable');
      const ownerId = ownerIdFor(captured.jobId); const identity = `${captured.kind === 'managed' ? 'managed' : 'observed'}:${captured.nonce}`;
      let grant: OutputGrant;
      try { grant = await this.ports.ledger.reserve({ ownerId, identity, bytes: captured.logs ? MAX_OWNER_OUTPUT_GRANT_BYTES : 0 }); }
      catch (error) {
        // A reserve may report after its durable rename.  No owner effect has
        // started on this path, so reclaim only the grant this freshly captured
        // nonce proves belongs to this request.  If inspection or release is
        // uncertain, leave it charged for later reconciliation.
        const current = await this.ports.ledger.get(ownerId).catch(() => undefined);
        if (current?.identity === identity)
          await this.ports.ledger.release({ grant: current, proof: { kind: 'positively-absent' } }).catch(() => undefined);
        throw error;
      }
      return new CaptureReservation(captured.jobId, ownerId, identity, grant, this.ports.ledger);
    });
  }

  private async reconcile(): Promise<void> {
    const inventory = await this.ports.inventory();
    if (!inventory.complete) throw new JobResourceError('Output owner inventory is incomplete.', 'Unavailable');
    const owners = inventory.owners.map((owner) => ({ ...owner }));
    if (owners.length > 128) throw new JobResourceError('Output owner inventory exceeds its bound.', 'Conflict');
    const ids = new Set<string>();
    for (const owner of owners) {
      this.validOwner(owner); const id = ownerIdFor(owner.jobId);
      if (ids.has(id)) throw new JobResourceError('Output owner inventory conflicts.', 'Conflict'); ids.add(id);
      if (!owner.verified || !owner.reachable) throw new JobResourceError('An output owner is not safely verifiable.', 'Unavailable');
    }
    const ledger = await this.ports.ledger.snapshot();
    const plan = await this.loadPlan();
    if (!inventory.ledgerPresent && owners.length === 0) { if (plan !== undefined) this.validatePlan(plan, owners); await this.clearPlan(); return; }
    for (const owner of owners) {
      const grant = ledger.grants.find((candidate) => candidate.ownerId === ownerIdFor(owner.jobId));
      if (grant !== undefined && (grant.identity !== owner.identity || owner.durableCapBytes > grant.bytes || owner.retainedBytes > grant.bytes)) throw new JobResourceError('Existing output grant is inconsistent with its owner.', 'Conflict');
    }
    const missing = owners.filter((owner) => !ledger.grants.some((grant) => grant.ownerId === ownerIdFor(owner.jobId)));
    if (missing.length === 0 && inventory.ledgerPresent) { if (plan !== undefined) this.validatePlan(plan, owners); await this.clearPlan(); return; }
    const entries = plan?.entries ?? this.plan(missing, ledger.reservedBytes);
    this.validatePlan({ version: 1, entries }, owners);
    if (missing.some((owner) => !entries.some((entry) => entry.ownerId === ownerIdFor(owner.jobId) && entry.identity === owner.identity))) throw new JobResourceError('Output migration plan does not match inventory.', 'Conflict');
    await this.savePlan({ version: 1, entries });
    for (const entry of entries) {
      const owner = owners.find((candidate) => ownerIdFor(candidate.jobId) === entry.ownerId)!;
      if (entry.phase !== 'planned' && (owner.durableCapBytes > entry.capBytes || owner.retainedBytes > entry.capBytes)) throw new JobResourceError('Migration plan no longer matches owner capacity.', 'Conflict');
      if (entry.phase === 'granted') {
        const grant = await this.ports.ledger.get(entry.ownerId);
        if (!grant || grant.identity !== entry.identity || grant.bytes !== entry.capBytes) throw new JobResourceError('A migrated output grant disappeared.', 'Conflict');
        continue;
      }
      if (entry.phase === 'planned') {
        let proof: { durableCapBytes: number; retainedBytes: number };
        try { proof = await this.ports.maintain({ owner, capBytes: entry.capBytes }); }
        catch { throw new JobResourceError('Legacy output owner maintenance is unavailable.', 'Unavailable'); }
        if (!this.validProof(proof, entry.capBytes)) throw new JobResourceError('Owner did not durably enforce its migration cap.', 'Conflict');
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
  private validJob(jobId: unknown): asserts jobId is string { if (typeof jobId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(jobId)) throw new JobResourceError('Invalid output job identity.', 'Conflict'); }
  private validOwner(owner: ResourceOwner): void { this.validJob(owner.jobId); if ((owner.kind !== 'managed' && owner.kind !== 'observed') || typeof owner.identity !== 'string' || owner.identity.length < 1 || owner.identity.length > 512 || !Number.isSafeInteger(owner.retainedBytes) || !Number.isSafeInteger(owner.durableCapBytes) || owner.retainedBytes < 0 || owner.durableCapBytes < 0 || owner.retainedBytes > MAX_OWNER_OUTPUT_GRANT_BYTES || owner.durableCapBytes > MAX_OWNER_OUTPUT_GRANT_BYTES) throw new JobResourceError('Invalid output owner inventory.', 'Conflict'); }
  private validProof(proof: { durableCapBytes: number; retainedBytes: number }, cap: number): boolean { return Number.isSafeInteger(proof?.durableCapBytes) && Number.isSafeInteger(proof?.retainedBytes) && proof.durableCapBytes >= 0 && proof.retainedBytes >= 0 && proof.durableCapBytes <= cap && proof.retainedBytes <= cap; }
  private validatePlan(plan: Plan, owners: readonly ResourceOwner[]): void { if (plan.version !== 1 || plan.entries.length > 128) throw new JobResourceError('Output migration plan is invalid.', 'Conflict'); const seen = new Set<string>(); let total = 0; for (const entry of plan.entries) { this.validJob(entry.jobId); if (entry.ownerId !== ownerIdFor(entry.jobId) || typeof entry.identity !== 'string' || entry.identity.length < 1 || entry.identity.length > 512 || !Number.isSafeInteger(entry.capBytes) || entry.capBytes < 0 || entry.capBytes > MAX_OWNER_OUTPUT_GRANT_BYTES || !['planned', 'maintained', 'granted'].includes(entry.phase) || seen.has(entry.ownerId)) throw new JobResourceError('Output migration plan is invalid.', 'Conflict'); seen.add(entry.ownerId); total += entry.capBytes; const owner = owners.find((candidate) => candidate.jobId === entry.jobId && candidate.identity === entry.identity); if (!owner) throw new JobResourceError('Output migration plan does not match inventory.', 'Conflict'); if (entry.phase !== 'planned' && (owner.durableCapBytes > entry.capBytes || owner.retainedBytes > entry.capBytes)) throw new JobResourceError('Migration plan no longer matches owner capacity.', 'Conflict'); } if (total > MAX_AGGREGATE_OUTPUT_GRANT_BYTES) throw new JobResourceError('Output migration plan is invalid.', 'Conflict'); }
  private path(): string { return join(this.root, 'job-output-migration.json'); }
  private async loadPlan(): Promise<Plan | undefined> { const path = this.path(); try { const parent = await lstat(dirname(path)); if (!parent.isDirectory() || parent.isSymbolicLink()) throw new Error(); const info = await lstat(path); if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_PLAN_BYTES) throw new Error(); const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW); let raw: string; try { raw = await file.readFile({ encoding: 'utf8' }); } finally { await file.close(); } const plan = JSON.parse(raw) as Plan; if (plan.version !== 1 || !Array.isArray(plan.entries) || plan.entries.length > 128 || !plan.entries.every((entry) => entry && typeof entry.ownerId === 'string' && typeof entry.jobId === 'string' && typeof entry.identity === 'string' && Number.isSafeInteger(entry.capBytes) && entry.capBytes >= 0 && entry.capBytes <= MAX_OWNER_OUTPUT_GRANT_BYTES && ['planned', 'maintained', 'granted'].includes(entry.phase))) throw new Error(); return plan; } catch (error: any) { if (error?.code === 'ENOENT') return undefined; throw new JobResourceError('Output migration plan is unavailable or corrupt.', 'Unavailable'); } }
  private async savePlan(plan: Plan): Promise<void> { const path = this.path(); const directory = dirname(path); const temporary = `${path}.${randomUUID()}.tmp`; let file; let dir; try { const contents = JSON.stringify(plan); if (Buffer.byteLength(contents) > MAX_PLAN_BYTES) throw new Error(); await mkdir(directory, { recursive: true }); const parent = await lstat(directory); if (!parent.isDirectory() || parent.isSymbolicLink()) throw new Error(); file = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600); await file.writeFile(contents); await file.sync(); await file.close(); file = undefined; await rename(temporary, path); await this.options.faults?.afterPlanRename?.(); dir = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW); await dir.sync(); } catch { await unlink(temporary).catch(() => undefined); throw new JobResourceError('Output migration plan could not be persisted.', 'Unavailable'); } finally { await file?.close().catch(() => undefined); await dir?.close().catch(() => undefined); } }
  private async clearPlan(): Promise<void> { const path = this.path(); const directory = dirname(path); let dir; try { const parent = await lstat(directory); if (!parent.isDirectory() || parent.isSymbolicLink()) throw new Error(); await unlink(path); dir = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW); await dir.sync(); } catch (error: any) { if (error?.code !== 'ENOENT') throw new JobResourceError('Output migration plan could not be cleared.', 'Unavailable'); } finally { await dir?.close().catch(() => undefined); } }
  private async serial<T>(work: () => Promise<T>): Promise<T> { const previous = this.queue; let release!: () => void; this.queue = new Promise<void>((resolve) => { release = resolve; }); await previous; try { return await work(); } finally { release(); } }
}

export class CaptureReservation {
  private state: 'before-effect' | 'after-effect' | 'rolling-back' | 'retired' = 'before-effect';
  constructor(readonly jobId: string, readonly ownerId: string, readonly identity: string, readonly grant: OutputGrant, private readonly ledger: ResourceLedger) {}
  markEffectBoundary(): void { if (this.state !== 'before-effect') throw new JobResourceError('Capture effect cannot start after rollback begins.', 'Conflict'); this.state = 'after-effect'; }
  get effectBoundary(): 'before-effect' | 'after-effect' { return this.state === 'before-effect' ? 'before-effect' : 'after-effect'; }
  async rollbackProvablyNotStarted(): Promise<void> { if (this.state !== 'before-effect') throw new JobResourceError('Capture effect may have started; its grant remains charged.', 'Conflict'); this.state = 'rolling-back'; try { await this.ledger.release({ grant: this.grant, proof: { kind: 'positively-absent' } }); this.state = 'retired'; } catch (error) { this.state = 'after-effect'; throw error; } }
}
export function ownerIdFor(jobId: string): string { return `job:${createHash('sha256').update(jobId).digest('hex')}`; }
