/**
 * Production ports for JobResourceService.  This deliberately runs before
 * either capture loop starts: inventory is a read/owner-maintenance phase,
 * never a reason to let an unaccounted owner write while migration runs.
 */
import { constants } from 'node:fs';
import { lstat, mkdir, open, opendir, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';

import { JobOutputBudget, MAX_OWNER_OUTPUT_GRANT_BYTES, type OutputGrant } from './job-output-budget.js';
import { JobOutputStore } from './job-output-store.js';
import { JobRegistry } from './job-registry.js';
import { JobSupervisorConnection, type SupervisorMaintenance } from './job-supervisor.js';
import { JobResourceService, ownerIdFor, type JobResourceOptions, type ResourceInventory, type ResourceOwner } from './job-resource-service.js';

const JOB_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const OWNER_MARKER_MAX_BYTES = 8_192;
const SOURCE_MAX_BYTES = 8_192;
const MAX_JOB_DIRECTORY_ENTRIES = 128;
const TERMINAL_CAP_BYTES = 64 * 1024 + 1024 * 1024;

type ManagedMarker = { version: 2; jobId: string; nonce: string };
type RetiredManagedMarker = { version: 1; jobId: string; nonce: string; retiredAt: string };
type ObservedSource = { version: 1; owner?: { identity: string; pid: number; procStart: string }; log?: { path: string; roots: string[]; dev: number; ino: number; offset: number } };
export type ManagedOwnerConnection = { maintainOwner(capBytes?: number): Promise<SupervisorMaintenance>; retireOwner?(): Promise<SupervisorMaintenance> };
export interface JobResourceRuntimeOptions {
  ledger?: JobOutputBudget;
  connectManaged?: (descriptorPath: string) => Promise<ManagedOwnerConnection>;
  service?: JobResourceOptions;
  faults?: { afterObservedSourceRename?(): void | Promise<void> };
  /** Adopted polling supplies this only after its final tail is quiescent. */
  observedDrain?: (jobId: string) => Promise<{ drained: boolean; terminalAt?: string }>;
}

/** Owns the one ledger writer and exposes an initialized admission service. */
export class JobResourceRuntime {
  readonly ledger: JobOutputBudget;
  readonly service: JobResourceService;
  private readonly connectManaged: (descriptorPath: string) => Promise<ManagedOwnerConnection>;
  private readonly faults: JobResourceRuntimeOptions['faults'];
  private readonly observedDrain: JobResourceRuntimeOptions['observedDrain'];
  private terminalMaintenance: Promise<void> | undefined;
  private disposed = false;

  constructor(readonly vsagentDir: string, private readonly registry: JobRegistry, private readonly output: JobOutputStore, options: JobResourceRuntimeOptions = {}) {
    this.ledger = options.ledger ?? new JobOutputBudget(vsagentDir);
    this.connectManaged = options.connectManaged ?? JobSupervisorConnection.fromDescriptor;
    this.faults = options.faults;
    this.observedDrain = options.observedDrain;
    this.service = new JobResourceService(vsagentDir, {
      ledger: this.ledger,
      inventory: () => this.inventory(),
      maintain: (request) => this.maintain(request.owner, request.capBytes),
    }, options.service);
  }

  async initialize(): Promise<void> { await this.service.initialize(); }
  async dispose(): Promise<void> { this.disposed = true; await this.terminalMaintenance; }

  /** Exact owner/grant pair used by the expiry coordinator. Any incomplete
   * inventory defers retirement rather than guessing at a durable owner. */
  async retirementResource(jobId: string): Promise<{ identity: string; grant: OutputGrant } | undefined> {
    const inventory = await this.inventory(); if (!inventory.complete) return undefined;
    const owner = inventory.owners.find((entry) => entry.jobId === jobId);
    if (!owner?.verified || !owner.reachable) return undefined;
    const grant = await this.ledger.get(ownerIdFor(jobId));
    return grant && grant.identity === owner.identity ? { identity: owner.identity, grant } : undefined;
  }

  /** Proves output ownership has been retired. Observed jobs only quiesce
   * their tail and compact their own output; this path never signals a PID. */
  async retireOwner(jobId: string, resource: { identity: string; grant: OutputGrant }): Promise<{ kind: 'retired' }> {
    const grant = await this.ledger.get(ownerIdFor(jobId));
    if (!grant || !sameGrant(grant, resource.grant) || grant.identity !== resource.identity) throw new Error('retirement resource changed');
    const job = this.registry.get(jobId); if (!job || !terminal(job.state)) throw new Error('retirement job is not terminal');
    if (job.ownership === 'managed') {
      const marker = await readPrivateJson<ManagedMarker>(join(this.vsagentDir, 'jobs', jobId, 'supervisor-owner.json'), OWNER_MARKER_MAX_BYTES, managedMarker);
      if (marker.kind !== 'value' || resource.identity !== `managed:${marker.value.nonce}`) throw new Error('managed owner marker changed');
      const retired = await readPrivateJson<RetiredManagedMarker>(join(this.vsagentDir, 'jobs', jobId, 'supervisor-retired.json'), OWNER_MARKER_MAX_BYTES, retiredManagedMarker);
      if (retired.kind === 'value' && retired.value.jobId === jobId && retired.value.nonce === marker.value.nonce) return { kind: 'retired' };
      const connection = await this.connectManaged(join(this.vsagentDir, 'jobs', jobId, 'supervisor.json'));
      if (!connection.retireOwner) throw new Error('managed owner retirement is unavailable');
      const proof = await connection.retireOwner();
      if (proof.jobId !== jobId || proof.nonce !== marker.value.nonce || !proof.drained || proof.capBytes !== 0 || proof.retainedBytes !== 0) throw new Error('managed owner retirement proof is invalid');
      return { kind: 'retired' };
    }
    if (!this.observedDrain) throw new Error('observed owner drain is unavailable');
    const drain = await this.observedDrain(jobId); if (!drain.drained || !validTime(drain.terminalAt)) throw new Error('observed owner is not drained');
    await this.maintain({ jobId, kind: 'observed', identity: resource.identity, retainedBytes: 0, durableCapBytes: 0, verified: true, reachable: true }, 0);
    return { kind: 'retired' };
  }

  /** Best-effort capacity recovery; uncertain owners and failed writes stay charged. */
  maintainTerminalGrants(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (!this.terminalMaintenance) this.terminalMaintenance = this.maintainTerminalGrantsNow().finally(() => { this.terminalMaintenance = undefined; });
    return this.terminalMaintenance;
  }
  private async maintainTerminalGrantsNow(): Promise<void> {
    const inventory = await this.inventory(); if (!inventory.complete) return;
    for (const owner of inventory.owners) {
      if (this.disposed) return;
      const grant = await this.ledger.get(ownerIdFor(owner.jobId)).catch(() => undefined);
      if (!grant || grant.identity !== owner.identity || grant.bytes <= TERMINAL_CAP_BYTES) continue;
      try {
        const proof = await this.terminalProof(owner, grant);
        if (!proof) continue;
        const current = await this.ledger.get(grant.ownerId); if (!current || current.identity !== owner.identity || current.token !== grant.token || current.generation !== grant.generation) continue;
        const target = Math.min(current.bytes, TERMINAL_CAP_BYTES);
        if (target < current.bytes) await this.ledger.shrink({ grant: current, bytes: target, proof });
      } catch {
        // A durable cap may already have changed if ledger persistence threw.
        // Reloading is sufficient: never assume that permits a new grant.
        await this.ledger.get(grant.ownerId).catch(() => undefined);
      }
    }
  }
  private async terminalProof(owner: ResourceOwner, grant: OutputGrant): Promise<{ durableCapBytes: number; retainedBytes: number } | undefined> {
    const target = Math.min(grant.bytes, TERMINAL_CAP_BYTES);
    if (owner.kind === 'managed') {
      const marker = await readPrivateJson<ManagedMarker>(join(this.vsagentDir, 'jobs', owner.jobId, 'supervisor-owner.json'), OWNER_MARKER_MAX_BYTES, managedMarker);
      if (marker.kind !== 'value' || owner.identity !== `managed:${marker.value.nonce}`) return undefined;
      const connection = await this.connectManaged(join(this.vsagentDir, 'jobs', owner.jobId, 'supervisor.json'));
      const before = await connection.maintainOwner();
      if (before.jobId !== owner.jobId || before.nonce !== marker.value.nonce || !before.drained || !validTime(before.terminalAt)) return undefined;
      const after = await connection.maintainOwner(target);
      if (after.jobId !== owner.jobId || after.nonce !== marker.value.nonce || !after.drained || !validTime(after.terminalAt) || !proofOf(after, target)) return undefined;
      return { durableCapBytes: after.capBytes, retainedBytes: after.retainedBytes };
    }
    const job = this.registry.get(owner.jobId); if (!job || !terminal(job.state) || !this.observedDrain) return undefined;
    const drained = await this.observedDrain(owner.jobId); if (!drained.drained || !validTime(drained.terminalAt)) return undefined;
    await this.maintain(owner, owner.durableCapBytes); // revalidate source/PID binding before lowering.
    const after = await this.output.maintainOwner(owner.jobId, target);
    if (!proofOf(after, target) || !validTime(after.terminalAt)) return undefined;
    return { durableCapBytes: after.capBytes, retainedBytes: after.retainedBytes };
  }

  /** Safe while adopted polling is paused. Any unknown durable owner closes admission. */
  async inventory(): Promise<ResourceInventory> {
    const listed = this.registry.list().jobs;
    const jobs = new Map(listed.map((job) => [job.jobId, job]));
    const entries = await this.jobDirectories();
    if (entries === undefined) return { complete: false, ledgerPresent: false, owners: [] };
    const owners: ResourceOwner[] = [];
    let complete = true;
    for (const jobId of entries) {
      const marker = await readPrivateJson<ManagedMarker>(join(this.vsagentDir, 'jobs', jobId, 'supervisor-owner.json'), OWNER_MARKER_MAX_BYTES, managedMarker);
      let source = await readPrivateJson<ObservedSource>(join(this.vsagentDir, 'jobs', jobId, 'observed-source.json'), SOURCE_MAX_BYTES, observedSource);
      if (marker.kind === 'unsafe' || source.kind === 'unsafe' || (marker.kind === 'value' && source.kind === 'value')) { complete = false; continue; }
      const job = jobs.get(jobId);
      if (marker.kind === 'value') {
        if (job !== undefined && job.ownership !== 'managed') { complete = false; continue; }
        // The descriptor authenticates this owner; registry loss must not turn
        // a live supervisor into an uncharged output writer.
        const verified = marker.value.jobId === jobId;
        const retired = await readPrivateJson<RetiredManagedMarker>(join(this.vsagentDir, 'jobs', jobId, 'supervisor-retired.json'), OWNER_MARKER_MAX_BYTES, retiredManagedMarker);
        const retiredOwner = retired.kind === 'value' && retired.value.jobId === jobId && retired.value.nonce === marker.value.nonce;
        if (retiredOwner && await this.ledger.get(ownerIdFor(jobId)) === undefined) continue;
        const owner: ResourceOwner = { jobId, kind: 'managed', identity: `managed:${marker.value.nonce}`, retainedBytes: 0, durableCapBytes: 0, verified, reachable: verified };
        if (retiredOwner) {
          // The supervisor durably wrote this only after cap=0 and final
          // drain, then closed its listener. It is the explicit replay proof.
          owner.reachable = verified;
        } else if (verified) {
          try { Object.assign(owner, await this.managedProof(owner)); } catch { owner.reachable = false; }
        }
        if (!owner.verified || !owner.reachable) complete = false;
        owners.push(owner);
        continue;
      }
      if (job?.ownership === 'observed' && (source.kind === 'missing' || (source.kind === 'value' && source.value.owner === undefined))) {
        // Earlier observed records had no capture identity. Polling is paused
        // while this runs, so atomically assigning one is safe and survives a
        // restart before the migration plan reaches the ledger.
        const identity = `observed:${randomBytes(32).toString('base64url')}`;
        const next: ObservedSource = { version: 1, ...(source.kind === 'value' && source.value.log ? { log: source.value.log } : {}), owner: { identity, pid: job.process?.pid ?? 0, procStart: job.process?.procStart ?? '' } };
        if (!observedSource(next) || !job.process) { complete = false; continue; }
        try { await this.writeObservedSource(jobId, next); } catch { complete = false; continue; }
        source = { kind: 'value', value: next };
      }
      if (source.kind === 'value' && source.value.owner !== undefined) {
        const owner = source.value.owner;
        const process = job?.process;
        const verified = job?.ownership === 'observed' && process !== undefined && process.pid === owner.pid && process.procStart === owner.procStart;
        const resourceOwner: ResourceOwner = { jobId, kind: 'observed', identity: owner.identity, retainedBytes: 0, durableCapBytes: 0, verified, reachable: verified };
        if (verified) {
          try { Object.assign(resourceOwner, await this.observedProof(resourceOwner)); } catch { resourceOwner.reachable = false; }
        }
        if (!resourceOwner.verified || !resourceOwner.reachable) complete = false;
        owners.push(resourceOwner);
        continue;
      }
      // Every safe job directory is an owner namespace. A descriptor-only,
      // output-only, or otherwise unclassified directory remains charged by
      // closing admission until a later repair explicitly classifies it.
      complete = false;
    }
    for (const job of listed) if (!entries.has(job.jobId)) complete = false;
    return { complete, ledgerPresent: await regularFile(join(this.vsagentDir, 'job-output-budget.json')), owners };
  }

  private async maintain(owner: ResourceOwner, capBytes: number): Promise<{ durableCapBytes: number; retainedBytes: number }> {
    if (owner.kind === 'managed') {
      const marker = await readPrivateJson<ManagedMarker>(join(this.vsagentDir, 'jobs', owner.jobId, 'supervisor-owner.json'), OWNER_MARKER_MAX_BYTES, managedMarker);
      if (marker.kind !== 'value' || marker.value.jobId !== owner.jobId || owner.identity !== `managed:${marker.value.nonce}`) throw new Error('managed owner marker changed');
      return this.managedProof(owner, capBytes, marker.value.nonce);
    }
    const source = await readPrivateJson<ObservedSource>(join(this.vsagentDir, 'jobs', owner.jobId, 'observed-source.json'), SOURCE_MAX_BYTES, observedSource);
    const job = this.registry.get(owner.jobId);
    if (source.kind !== 'value' || !source.value.owner || source.value.owner.identity !== owner.identity || job?.ownership !== 'observed' || job.process?.pid !== source.value.owner.pid || job.process.procStart !== source.value.owner.procStart) throw new Error('observed owner source changed');
    return this.observedProof(owner, capBytes);
  }

  private async managedProof(owner: ResourceOwner, capBytes?: number, expectedNonce?: string): Promise<{ durableCapBytes: number; retainedBytes: number }> {
    const connection = await this.connectManaged(join(this.vsagentDir, 'jobs', owner.jobId, 'supervisor.json'));
    const proof = await connection.maintainOwner(capBytes);
    if (proof.jobId !== owner.jobId || proof.nonce !== (expectedNonce ?? owner.identity.slice('managed:'.length)) || !proofOf(proof, capBytes ?? MAX_OWNER_OUTPUT_GRANT_BYTES)) throw new Error('managed owner proof is invalid');
    return { durableCapBytes: proof.capBytes, retainedBytes: proof.retainedBytes };
  }
  private async observedProof(owner: ResourceOwner, capBytes?: number): Promise<{ durableCapBytes: number; retainedBytes: number }> {
    const proof = await this.output.maintainOwner(owner.jobId, capBytes);
    if (!proofOf(proof, capBytes ?? MAX_OWNER_OUTPUT_GRANT_BYTES)) throw new Error('observed owner proof is invalid');
    return { durableCapBytes: proof.capBytes, retainedBytes: proof.retainedBytes };
  }

  private async jobDirectories(): Promise<Set<string> | undefined> {
    try {
      const root = join(this.vsagentDir, 'jobs'); const stat = await lstat(root);
      if (!stat.isDirectory() || stat.isSymbolicLink()) return undefined;
      const result = new Set<string>();
      const directory = await opendir(root); let count = 0;
      try { for await (const entry of directory) {
        if (++count > MAX_JOB_DIRECTORY_ENTRIES) return undefined;
        if (!entry.isDirectory() || entry.isSymbolicLink()) { if (JOB_ID.test(entry.name)) return undefined; continue; }
        if (!JOB_ID.test(entry.name)) continue;
        result.add(entry.name);
      } } finally { await directory.close().catch(() => undefined); }
      return result;
    } catch (error: any) { return error?.code === 'ENOENT' ? new Set() : undefined; }
  }
  private async writeObservedSource(jobId: string, source: ObservedSource): Promise<void> {
    const directory = join(this.vsagentDir, 'jobs', jobId); const path = join(directory, 'observed-source.json'); const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      const stat = await lstat(directory); if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('unsafe source directory');
      const text = JSON.stringify(source); if (Buffer.byteLength(text) > SOURCE_MAX_BYTES) throw new Error('source too large');
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const file = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      try { await file.writeFile(text); await file.sync(); } finally { await file.close(); }
      await rename(temporary, path); await this.faults?.afterObservedSourceRename?.(); await syncDirectory(directory);
    } catch (error) { await unlink(temporary).catch(() => undefined); throw error; }
  }
}

function proofOf(proof: { capBytes: unknown; retainedBytes: unknown }, cap: number): boolean {
  const durableCapBytes = proof.capBytes; const retainedBytes = proof.retainedBytes;
  return typeof durableCapBytes === 'number' && typeof retainedBytes === 'number' && Number.isSafeInteger(durableCapBytes) && Number.isSafeInteger(retainedBytes) && durableCapBytes >= 0 && retainedBytes >= 0 && durableCapBytes <= cap && retainedBytes <= cap;
}
function terminal(state: string): boolean { return state === 'exited' || state === 'failed' || state === 'stopped' || state === 'lost'; }
function validTime(value: unknown): value is string { return typeof value === 'string' && Number.isFinite(Date.parse(value)); }
function managedMarker(value: unknown): value is ManagedMarker { const item = value as ManagedMarker; return !!item && item.version === 2 && typeof item.jobId === 'string' && JOB_ID.test(item.jobId) && typeof item.nonce === 'string' && /^[A-Za-z0-9_-]{40,}$/.test(item.nonce); }
function retiredManagedMarker(value: unknown): value is RetiredManagedMarker { const item = value as RetiredManagedMarker; return !!item && item.version === 1 && typeof item.jobId === 'string' && JOB_ID.test(item.jobId) && typeof item.nonce === 'string' && /^[A-Za-z0-9_-]{40,}$/.test(item.nonce) && validTime(item.retiredAt); }
function sameGrant(left: OutputGrant, right: OutputGrant): boolean { return left.ownerId === right.ownerId && left.identity === right.identity && left.bytes === right.bytes && left.token === right.token && left.generation === right.generation; }
function observedSource(value: unknown): value is ObservedSource { const item = value as ObservedSource; const owner = item?.owner; const log = item?.log; return !!item && item.version === 1 && (owner === undefined || (typeof owner.identity === 'string' && /^observed:[A-Za-z0-9_-]{40,}$/.test(owner.identity) && Number.isInteger(owner.pid) && owner.pid > 0 && typeof owner.procStart === 'string' && owner.procStart.length > 0)) && (log === undefined || (typeof log.path === 'string' && Array.isArray(log.roots) && log.roots.every((root) => typeof root === 'string') && Number.isSafeInteger(log.dev) && Number.isSafeInteger(log.ino) && Number.isSafeInteger(log.offset) && log.offset >= 0)); }
async function regularFile(path: string): Promise<boolean> { try { const stat = await lstat(path); return stat.isFile() && !stat.isSymbolicLink(); } catch { return false; } }
async function syncDirectory(path: string): Promise<void> { const directory = await open(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW); try { await directory.sync(); } finally { await directory.close().catch(() => undefined); } }
async function readPrivateJson<T>(path: string, maximum: number, valid: (value: unknown) => value is T): Promise<{ kind: 'missing' | 'unsafe' } | { kind: 'value'; value: T }> {
  let file: Awaited<ReturnType<typeof open>> | undefined;
  try {
    const stat = await lstat(path); if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maximum || (stat.mode & 0o077) !== 0) return { kind: 'unsafe' };
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW); const value: unknown = JSON.parse(await file.readFile({ encoding: 'utf8' }));
    return valid(value) ? { kind: 'value', value } : { kind: 'unsafe' };
  } catch (error: any) { return error?.code === 'ENOENT' ? { kind: 'missing' } : { kind: 'unsafe' }; }
  finally { await file?.close().catch(() => undefined); }
}
