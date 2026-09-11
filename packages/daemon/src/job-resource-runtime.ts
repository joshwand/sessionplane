/**
 * Production ports for JobResourceService.  This deliberately runs before
 * either capture loop starts: inventory is a read/owner-maintenance phase,
 * never a reason to let an unaccounted owner write while migration runs.
 */
import { constants } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { JobOutputBudget, MAX_OWNER_OUTPUT_GRANT_BYTES } from './job-output-budget.js';
import { JobOutputStore } from './job-output-store.js';
import { JobRegistry } from './job-registry.js';
import { JobSupervisorConnection, type SupervisorMaintenance } from './job-supervisor.js';
import { JobResourceService, type JobResourceOptions, type ResourceInventory, type ResourceOwner } from './job-resource-service.js';

const JOB_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const OWNER_MARKER_MAX_BYTES = 8_192;
const SOURCE_MAX_BYTES = 8_192;

type ManagedMarker = { version: 2; jobId: string; nonce: string };
type ObservedSource = { version: 1; owner?: { identity: string; pid: number; procStart: string } };
export type ManagedOwnerConnection = { maintainOwner(capBytes?: number): Promise<SupervisorMaintenance> };
export interface JobResourceRuntimeOptions {
  ledger?: JobOutputBudget;
  connectManaged?: (descriptorPath: string) => Promise<ManagedOwnerConnection>;
  service?: JobResourceOptions;
}

/** Owns the one ledger writer and exposes an initialized admission service. */
export class JobResourceRuntime {
  readonly ledger: JobOutputBudget;
  readonly service: JobResourceService;
  private readonly connectManaged: (descriptorPath: string) => Promise<ManagedOwnerConnection>;

  constructor(readonly vsagentDir: string, private readonly registry: JobRegistry, private readonly output: JobOutputStore, options: JobResourceRuntimeOptions = {}) {
    this.ledger = options.ledger ?? new JobOutputBudget(vsagentDir);
    this.connectManaged = options.connectManaged ?? JobSupervisorConnection.fromDescriptor;
    this.service = new JobResourceService(vsagentDir, {
      ledger: this.ledger,
      inventory: () => this.inventory(),
      maintain: (request) => this.maintain(request.owner, request.capBytes),
    }, options.service);
  }

  async initialize(): Promise<void> { await this.service.initialize(); }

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
      const source = await readPrivateJson<ObservedSource>(join(this.vsagentDir, 'jobs', jobId, 'observed-source.json'), SOURCE_MAX_BYTES, observedSource);
      if (marker.kind === 'unsafe' || source.kind === 'unsafe' || (marker.kind === 'value' && source.kind === 'value')) { complete = false; continue; }
      const job = jobs.get(jobId);
      if (marker.kind === 'value') {
        const verified = job?.ownership === 'managed' && marker.value.jobId === jobId;
        const owner: ResourceOwner = { jobId, kind: 'managed', identity: `managed:${marker.value.nonce}`, retainedBytes: 0, durableCapBytes: 0, verified, reachable: verified };
        if (verified) {
          try { Object.assign(owner, await this.managedProof(owner)); } catch { owner.reachable = false; }
        }
        if (!owner.verified || !owner.reachable) complete = false;
        owners.push(owner);
        continue;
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
      // Registry-only records have no stable capture identity. They are legacy
      // owners, including terminal records, and must be reconciled explicitly.
      if (job !== undefined) complete = false;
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
      const entries = await readdir(root, { withFileTypes: true });
      const result = new Set<string>();
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.isSymbolicLink()) { if (JOB_ID.test(entry.name)) return undefined; continue; }
        if (!JOB_ID.test(entry.name)) continue;
        result.add(entry.name);
      }
      return result;
    } catch (error: any) { return error?.code === 'ENOENT' ? new Set() : undefined; }
  }
}

function proofOf(proof: { capBytes: unknown; retainedBytes: unknown }, cap: number): boolean {
  const durableCapBytes = proof.capBytes; const retainedBytes = proof.retainedBytes;
  return typeof durableCapBytes === 'number' && typeof retainedBytes === 'number' && Number.isSafeInteger(durableCapBytes) && Number.isSafeInteger(retainedBytes) && durableCapBytes >= 0 && retainedBytes >= 0 && durableCapBytes <= cap && retainedBytes <= cap;
}
function managedMarker(value: unknown): value is ManagedMarker { const item = value as ManagedMarker; return !!item && item.version === 2 && typeof item.jobId === 'string' && JOB_ID.test(item.jobId) && typeof item.nonce === 'string' && /^[A-Za-z0-9_-]{40,}$/.test(item.nonce); }
function observedSource(value: unknown): value is ObservedSource { const item = value as ObservedSource; const owner = item?.owner; return !!item && item.version === 1 && (owner === undefined || (typeof owner.identity === 'string' && /^observed:[A-Za-z0-9_-]{40,}$/.test(owner.identity) && Number.isInteger(owner.pid) && owner.pid > 0 && typeof owner.procStart === 'string' && owner.procStart.length > 0)); }
async function regularFile(path: string): Promise<boolean> { try { const stat = await lstat(path); return stat.isFile() && !stat.isSymbolicLink(); } catch { return false; } }
async function readPrivateJson<T>(path: string, maximum: number, valid: (value: unknown) => value is T): Promise<{ kind: 'missing' | 'unsafe' } | { kind: 'value'; value: T }> {
  let file: Awaited<ReturnType<typeof open>> | undefined;
  try {
    const stat = await lstat(path); if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maximum || (stat.mode & 0o077) !== 0) return { kind: 'unsafe' };
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW); const value: unknown = JSON.parse(await file.readFile({ encoding: 'utf8' }));
    return valid(value) ? { kind: 'value', value } : { kind: 'unsafe' };
  } catch (error: any) { return error?.code === 'ENOENT' ? { kind: 'missing' } : { kind: 'unsafe' }; }
  finally { await file?.close().catch(() => undefined); }
}
