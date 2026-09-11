import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const MAX_AGGREGATE_OUTPUT_GRANT_BYTES = 128 * 1024 * 1024;
export const MAX_OWNER_OUTPUT_GRANT_BYTES = 8 * 1024 * 1024;
const MAX_LEDGER_BYTES = 64 * 1024;
const MAX_GRANTS = 128;

export class JobOutputBudgetError extends Error {
  constructor(message: string, readonly code: 'Unavailable' | 'Conflict' | 'CapacityExceeded') { super(message); this.name = 'JobOutputBudgetError'; }
}

export type OutputGrant = Readonly<{ ownerId: string; identity: string; bytes: number; token: string; generation: number }>;
export type OutputBudgetSnapshot = Readonly<{ revision: number; grants: readonly OutputGrant[]; reservedBytes: number; availableBytes: number }>;
type State = { version: 1; revision: number; grants: Record<string, OutputGrant> };
export type OutputBudgetOptions = { faults?: { beforeSave?(): void | Promise<void>; afterRename?(): void | Promise<void>; beforeDirSync?(): void | Promise<void> } };

/**
 * The daemon is the single writer. Owners receive a token and generation so a
 * stale recovery path cannot lower or release a grant belonging to a new owner.
 */
export class JobOutputBudget {
  private queue: Promise<void> = Promise.resolve();
  constructor(private readonly root: string, private readonly options: OutputBudgetOptions = {}) {}

  reserve(request: { ownerId: string; identity: string; bytes?: number }): Promise<OutputGrant> {
    const captured = { ownerId: request.ownerId, identity: request.identity, bytes: request.bytes ?? MAX_OWNER_OUTPUT_GRANT_BYTES };
    return this.serial(async () => {
      this.validateOwner(captured.ownerId, captured.identity); this.validateBytes(captured.bytes);
      const state = await this.load(); const prior = this.lookup(state, captured.ownerId);
      if (prior !== undefined) {
        if (prior.identity === captured.identity && prior.bytes === captured.bytes) return prior;
        throw new JobOutputBudgetError('Output grant owner already exists.', 'Conflict');
      }
      this.assertGrantCount(state); this.assertCapacity(state, captured.bytes);
      const grant: OutputGrant = { ownerId: captured.ownerId, identity: captured.identity, bytes: captured.bytes, token: randomUUID(), generation: 1 };
      state.grants[grant.ownerId] = grant; await this.save(state); return grant;
    });
  }

  /** Explicit migration entrypoint. Normal admission must use reserve(). */
  reconcileLegacy(request: { ownerId: string; identity: string; bytes: number }): Promise<OutputGrant> {
    const captured = { ownerId: request.ownerId, identity: request.identity, bytes: request.bytes };
    return this.serial(async () => {
      this.validateOwner(captured.ownerId, captured.identity); this.validateBytes(captured.bytes);
      const state = await this.load(); const prior = this.lookup(state, captured.ownerId);
      if (prior !== undefined) {
        if (prior.identity !== captured.identity || prior.bytes !== captured.bytes) throw new JobOutputBudgetError('Legacy owner conflicts with a durable grant.', 'Conflict');
        return prior;
      }
      this.assertGrantCount(state); this.assertCapacity(state, captured.bytes);
      const grant: OutputGrant = { ownerId: captured.ownerId, identity: captured.identity, bytes: captured.bytes, token: randomUUID(), generation: 1 };
      state.grants[grant.ownerId] = grant; await this.save(state); return grant;
    });
  }

  get(ownerId: string): Promise<OutputGrant | undefined> { const captured = String(ownerId); this.validateOwnerId(captured); return this.serial(async () => this.lookup(await this.load(), captured)); }
  snapshot(): Promise<OutputBudgetSnapshot> { return this.serial(async () => this.snapshotOf(await this.load())); }

  shrink(request: { grant: OutputGrant; bytes: number; proof: { durableCapBytes: number; retainedBytes: number } }): Promise<OutputGrant> {
    const captured = { grant: { ...request.grant }, bytes: request.bytes, proof: { ...request.proof } };
    return this.serial(async () => {
      this.validateBytes(captured.bytes); this.validateProof(captured.proof);
      const state = await this.load(); const current = this.match(state, captured.grant);
      if (captured.bytes > current.bytes || captured.bytes < Math.max(captured.proof.durableCapBytes, captured.proof.retainedBytes))
        throw new JobOutputBudgetError('Owner durable-cap proof does not permit this shrink.', 'Conflict');
      if (captured.bytes === current.bytes) return current;
      const next: OutputGrant = { ...current, bytes: captured.bytes, generation: current.generation + 1 };
      state.grants[next.ownerId] = next; await this.save(state); return next;
    });
  }

  release(request: { grant: OutputGrant; proof: { kind: 'retired' | 'positively-absent' } }): Promise<void> {
    const captured = { grant: { ...request.grant }, proof: { ...request.proof } };
    return this.serial(async () => {
      if (captured.proof.kind !== 'retired' && captured.proof.kind !== 'positively-absent') throw new JobOutputBudgetError('Output release needs retirement proof.', 'Conflict');
      const state = await this.load(); const current = this.match(state, captured.grant);
      delete state.grants[current.ownerId]; await this.save(state);
    });
  }

  private async load(): Promise<State> {
    const path = this.path();
    try {
      const parent = await lstat(dirname(path));
      if (!parent.isDirectory() || parent.isSymbolicLink()) throw new JobOutputBudgetError('Output budget directory is unsafe.', 'Unavailable');
      const info = await lstat(path);
      if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_LEDGER_BYTES) throw new JobOutputBudgetError('Output budget ledger is invalid.', 'Unavailable');
      const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
      let raw: string; try { raw = await file.readFile({ encoding: 'utf8' }); } finally { await file.close(); }
      return this.validate(JSON.parse(raw));
    } catch (error: any) {
      if (error?.code === 'ENOENT') return { version: 1, revision: 0, grants: Object.create(null) };
      if (error instanceof JobOutputBudgetError) throw error;
      throw new JobOutputBudgetError('Output budget ledger is unavailable or corrupt.', 'Unavailable');
    }
  }

  private async save(state: State): Promise<void> {
    const path = this.path(); const directory = dirname(path); const temporary = `${path}.${randomUUID()}.tmp`; let file; let dir;
    try {
      await this.options.faults?.beforeSave?.(); state.revision++;
      await mkdir(directory, { recursive: true }); const parent = await lstat(directory);
      if (!parent.isDirectory() || parent.isSymbolicLink()) throw new Error('unsafe ledger directory');
      const contents = JSON.stringify(state); if (Buffer.byteLength(contents) > MAX_LEDGER_BYTES) throw new Error('ledger exceeds bounded storage');
      file = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      await file.writeFile(contents); await file.sync(); await file.close(); file = undefined;
      await rename(temporary, path);
      await this.options.faults?.afterRename?.(); await this.options.faults?.beforeDirSync?.();
      dir = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW); await dir.sync();
    } catch { await unlink(temporary).catch(() => undefined); throw new JobOutputBudgetError('Output budget ledger could not be persisted.', 'Unavailable'); }
    finally { await file?.close().catch(() => undefined); await dir?.close().catch(() => undefined); }
  }

  private validate(value: unknown): State {
    const state = value as State;
    if (!state || typeof state !== 'object' || state.version !== 1 || !Number.isSafeInteger(state.revision) || state.revision < 0 || !state.grants || typeof state.grants !== 'object' || Array.isArray(state.grants)) throw new JobOutputBudgetError('Output budget ledger is invalid.', 'Unavailable');
    const grants = Object.values(state.grants);
    if (grants.length > MAX_GRANTS) throw new JobOutputBudgetError('Output budget ledger is invalid.', 'Unavailable');
    let total = 0;
    for (const grant of grants) {
      if (!grant || typeof grant !== 'object') throw new JobOutputBudgetError('Output budget ledger is invalid.', 'Unavailable');
      this.validateOwner(grant.ownerId, grant.identity); this.validateBytes(grant.bytes);
      if (typeof grant.token !== 'string' || !/^[0-9a-f-]{36}$/.test(grant.token) || !Number.isSafeInteger(grant.generation) || grant.generation < 1 || this.lookup(state, grant.ownerId) !== grant) throw new JobOutputBudgetError('Output budget ledger is invalid.', 'Unavailable');
      total += grant.bytes;
    }
    if (total > MAX_AGGREGATE_OUTPUT_GRANT_BYTES) throw new JobOutputBudgetError('Output budget ledger is invalid.', 'Unavailable');
    return state;
  }
  private validateOwner(ownerId: unknown, identity: unknown): asserts ownerId is string {
    this.validateOwnerId(ownerId); if (typeof identity !== 'string' || identity.length < 1 || identity.length > 512) throw new JobOutputBudgetError('Output grant identity is invalid.', 'Conflict');
  }
  private validateOwnerId(ownerId: unknown): asserts ownerId is string { if (typeof ownerId !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(ownerId) || ['__proto__', 'constructor', 'prototype'].includes(ownerId)) throw new JobOutputBudgetError('Output grant owner is invalid.', 'Conflict'); }
  private validateBytes(bytes: unknown): asserts bytes is number {
    if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 0 || bytes > MAX_OWNER_OUTPUT_GRANT_BYTES) throw new JobOutputBudgetError('Output grant bytes are invalid.', 'Conflict');
  }
  private validateProof(proof: { durableCapBytes: number; retainedBytes: number }): void { this.validateBytes(proof?.durableCapBytes); this.validateBytes(proof?.retainedBytes); }
  private assertCapacity(state: State, bytes: number): void { if (this.total(state) + bytes > MAX_AGGREGATE_OUTPUT_GRANT_BYTES) throw new JobOutputBudgetError('Aggregate output capacity is exhausted.', 'CapacityExceeded'); }
  private assertGrantCount(state: State): void { if (Object.keys(state.grants).length >= MAX_GRANTS) throw new JobOutputBudgetError('Output grant count is exhausted.', 'CapacityExceeded'); }
  private lookup(state: State, ownerId: string): OutputGrant | undefined { return Object.hasOwn(state.grants, ownerId) ? state.grants[ownerId] : undefined; }
  private match(state: State, grant: OutputGrant): OutputGrant {
    this.validateOwner(grant?.ownerId, grant?.identity);
    const current = this.lookup(state, grant.ownerId);
    if (!current || current.identity !== grant.identity || current.token !== grant.token || current.generation !== grant.generation || current.bytes !== grant.bytes) throw new JobOutputBudgetError('Output grant proof is stale or foreign.', 'Conflict');
    return current;
  }
  private total(state: State): number { return Object.values(state.grants).reduce((total, grant) => total + grant.bytes, 0); }
  private snapshotOf(state: State): OutputBudgetSnapshot { const grants = Object.values(state.grants); const reservedBytes = this.total(state); return { revision: state.revision, grants, reservedBytes, availableBytes: MAX_AGGREGATE_OUTPUT_GRANT_BYTES - reservedBytes }; }
  private path(): string { return join(this.root, 'job-output-budget.json'); }
  private async serial<T>(work: () => Promise<T>): Promise<T> { const previous = this.queue; let release!: () => void; this.queue = new Promise<void>((resolve) => { release = resolve; }); await previous; try { return await work(); } finally { release(); } }
}
