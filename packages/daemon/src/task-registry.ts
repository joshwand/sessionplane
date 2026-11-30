// Durable, provider-qualified recursive task identity. This deliberately has
// no provider discovery or RPC dependency: adapters provide evidence and the
// server will project it in a later increment.
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';

import type { TaskNode, TaskParent, TaskRef, TaskSummary, TaskTranscriptResolution, TaskTranscriptTarget } from '@sessionplane/protocol';

const STORE_VERSION = 1;
const DEFAULT_PAGE_SIZE = 200;
const MAX_PAGE_SIZE = 1_000;
const DEFAULT_SNAPSHOT_TTL_MS = 60_000;
const MAX_SNAPSHOTS = 16;

const taskRefSchema = z.object({ rootSessionId: z.string().min(1), taskKey: z.string().min(1) }).strict();
const providerIdentitySchema = z.object({ provider: z.string().min(1), ownerSessionId: z.string().min(1).optional(), providerTaskId: z.string().min(1), executionId: z.string().min(1).nullable() }).strict();
const taskSummarySchema = z.object({ taskId: z.string(), kind: z.enum(['subagent', 'tool-run']), label: z.string(), state: z.enum(['running', 'ok', 'error', 'stopped', 'closed']) }).passthrough();
const parentSchema = z.union([
  z.object({ kind: z.literal('session'), sessionId: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('task'), ref: taskRefSchema }).strict(),
  z.null(),
]);
const persistedNodeSchema = z.object({
  ref: taskRefSchema, identity: providerIdentitySchema,
  parent: parentSchema, parentage: z.enum(['verified', 'unresolved']),
  summary: taskSummarySchema,
  provider: z.string().min(1), ownerSessionId: z.string().min(1).optional(), executionId: z.string().min(1).optional(), turnId: z.string().min(1).optional(),
  lifetime: z.enum(['turn-bound', 'background', 'unknown']), relationToOwnerTurn: z.enum(['blocking', 'non-blocking', 'unknown']), observation: z.enum(['live', 'historical', 'unknown']),
  control: z.object({ canStop: z.boolean(), canOpenTranscript: z.boolean(), stopScope: z.enum(['task', 'subtree', 'unknown']) }).strict(),
  transcript: z.object({ sessionId: z.string().min(1), agentId: z.string().min(1).optional(), threadId: z.string().min(1).optional() }).strict().optional(),
  revision: z.string().regex(/^\d+$/), stub: z.boolean().optional(), diagnostic: z.enum(['unresolved-parent', 'cross-root-parent', 'cycle']).optional(), removed: z.boolean().optional(),
}).strict();
const persistedStoreSchema = z.object({ version: z.number().int(), nextTaskId: z.number().int().positive(), nextRevision: z.number().int().nonnegative(), discoveryComplete: z.record(z.string(), z.boolean()), nodes: z.array(persistedNodeSchema) }).strict();
const observationParentSchema = z.union([z.object({ kind: z.literal('session'), sessionId: z.string().min(1) }).strict(), z.object({ kind: z.literal('task'), rootSessionId: z.string().min(1), identity: providerIdentitySchema }).strict(), z.null()]);
const observationSchema = z.object({ rootSessionId: z.string().min(1), provider: z.string().min(1), ownerSessionId: z.string().min(1).optional(), providerTaskId: z.string().min(1), executionId: z.string().min(1).nullable(), summary: taskSummarySchema, parent: observationParentSchema.optional(), turnId: z.string().min(1).optional(), lifetime: z.enum(['turn-bound', 'background', 'unknown']).optional(), relationToOwnerTurn: z.enum(['blocking', 'non-blocking', 'unknown']).optional(), observation: z.enum(['live', 'historical', 'unknown']).optional(), control: z.object({ canStop: z.boolean(), canOpenTranscript: z.boolean(), stopScope: z.enum(['task', 'subtree', 'unknown']) }).strict().optional(), transcript: z.object({ sessionId: z.string().min(1), agentId: z.string().min(1).optional(), threadId: z.string().min(1).optional() }).strict().optional() }).strict();

export type ExecutionIdentity = string | null; // null is an explicit, persisted "unknown" sentinel.

export interface ProviderTaskIdentity {
  provider: string;
  ownerSessionId?: string;
  providerTaskId: string;
  executionId: ExecutionIdentity;
}

export type ObservedTaskParent =
  | { kind: 'session'; sessionId: string }
  | { kind: 'task'; rootSessionId: string; identity: ProviderTaskIdentity }
  | null;

export interface TaskObservation extends ProviderTaskIdentity {
  rootSessionId: string;
  summary: TaskSummary;
  parent?: ObservedTaskParent;
  turnId?: string;
  lifetime?: TaskNode['lifetime'];
  relationToOwnerTurn?: TaskNode['relationToOwnerTurn'];
  observation?: TaskNode['observation'];
  control?: TaskNode['control'];
  transcript?: TaskNode['transcript'];
}

export interface TaskRegistryEvent {
  type: 'updated' | 'removed';
  ref: TaskRef;
  revision: string;
}

export class TaskRegistryError extends Error {
  constructor(
    message: string,
    readonly code: 'TaskRegistryCorrupt' | 'TaskRegistrySchemaTooNew' | 'TaskSnapshotExpired',
  ) {
    super(message);
  }
}

interface PersistedNode extends TaskNode {
  identity: ProviderTaskIdentity;
  stub?: boolean;
  diagnostic?: 'unresolved-parent' | 'cross-root-parent' | 'cycle';
  removed?: boolean;
}
interface PersistedStore {
  version: number;
  nextTaskId: number;
  nextRevision: number;
  discoveryComplete: Record<string, boolean>;
  nodes: PersistedNode[];
}
interface Snapshot { root: string; expiresAt: number; nodes: TaskNode[]; revision: string; discoveryComplete: boolean; }
interface LineageSnapshot { ref: TaskRef; expiresAt: number; nodes: TaskNode[]; }

export interface TaskRegistryOptions {
  now?: () => number;
  newId?: () => string;
  snapshotTtlMs?: number;
  /** Test seam for proving a failed atomic write never publishes memory/events. */
  persist?: (path: string, contents: string) => Promise<void>;
}

export function taskRegistryPath(vsagentDir: string): string {
  return join(vsagentDir, 'task-registry.json');
}

export class TaskRegistry {
  private readonly now: () => number;
  private readonly newId: () => string;
  private readonly snapshotTtlMs: number;
  private readonly persist: (path: string, contents: string) => Promise<void>;
  private store: PersistedStore = { version: STORE_VERSION, nextTaskId: 1, nextRevision: 0, discoveryComplete: safeCoverageMap(), nodes: [] };
  private readonly snapshots = new Map<string, Snapshot>();
  private readonly lineageSnapshots = new Map<string, LineageSnapshot>();
  private readonly listeners = new Set<(event: TaskRegistryEvent) => void>();
  private serial: Promise<void> = Promise.resolve();
  private loading = false;
  private mutated = false;
  private initialized = false;

  constructor(readonly path: string, options: TaskRegistryOptions = {}) {
    this.now = options.now ?? Date.now;
    this.newId = options.newId ?? randomUUID;
    this.snapshotTtlMs = options.snapshotTtlMs ?? DEFAULT_SNAPSHOT_TTL_MS;
    this.persist = options.persist ?? atomicWrite;
  }

  async load(): Promise<void> {
    if (this.loading || this.mutated || this.initialized) throw new Error('Task registry load must happen exactly once before reads or mutations begin.');
    this.loading = true;
    try {
    let raw: string;
    try { raw = await readFile(this.path, 'utf8'); } catch (error: unknown) {
      if (isMissing(error)) { this.initialized = true; return; }
      throw error;
    }
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { throw new TaskRegistryError('Task registry JSON is malformed; left untouched.', 'TaskRegistryCorrupt'); }
    if (!parsed || typeof parsed !== 'object' || !Number.isInteger((parsed as { version?: unknown }).version)) throw new TaskRegistryError('Task registry shape is malformed; left untouched.', 'TaskRegistryCorrupt');
    if ((parsed as PersistedStore).version > STORE_VERSION) throw new TaskRegistryError('Task registry was written by a newer daemon; left untouched.', 'TaskRegistrySchemaTooNew');
    const validated = persistedStoreSchema.safeParse(parsed);
    const loaded = validated.success ? clone(validated.data) as PersistedStore : undefined;
    if (!loaded || !validGraph(loaded)) throw new TaskRegistryError('Task registry shape is malformed; left untouched.', 'TaskRegistryCorrupt');
    if (loaded.version !== STORE_VERSION) throw new TaskRegistryError('Unsupported task registry schema; left untouched.', 'TaskRegistryCorrupt');
    loaded.discoveryComplete = safeCoverageMap(loaded.discoveryComplete);
    this.store = loaded;
    // A persisted control handle and a last-seen live indication are history,
    // not proof that a provider process survived this daemon restart.
    for (const node of this.store.nodes) {
      let changed = false;
      if (node.control.canStop || node.control.stopScope !== 'unknown') changed = true;
      node.control = { ...node.control, canStop: false, stopScope: 'unknown' };
      if (node.observation === 'live') { node.observation = 'unknown'; changed = true; }
      if (changed) this.bump(node);
    }
    // Discovery must be re-established by provider evidence after a restart.
    for (const root of Object.keys(this.store.discoveryComplete)) setCoverage(this.store.discoveryComplete, root, false);
    this.nextRevision();
    this.snapshots.clear();
    this.lineageSnapshots.clear();
    this.initialized = true;
    } finally { this.loading = false; }
  }

  subscribe(listener: (event: TaskRegistryEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async upsert(observation: TaskObservation): Promise<TaskNode> {
    const parsed = parseObservation(observation);
    return this.mutate(() => {
      const identity = identityOf(parsed);
      let node = this.findIdentity(parsed.rootSessionId, identity);
      if (!node) {
        node = this.newNode(parsed.rootSessionId, identity, parsed.summary, false);
        this.store.nodes.push(node);
      }
      const wasStub = node.stub;
      Object.assign(node, {
        summary: clone(parsed.summary), provider: parsed.provider,
        ownerSessionId: parsed.ownerSessionId, executionId: parsed.executionId ?? undefined,
        turnId: parsed.turnId, lifetime: parsed.lifetime ?? 'unknown',
        relationToOwnerTurn: parsed.relationToOwnerTurn ?? 'unknown', observation: parsed.observation ?? 'unknown',
        control: clone(parsed.control ?? { canStop: false, canOpenTranscript: false, stopScope: 'unknown' }),
        transcript: parsed.transcript && clone(parsed.transcript), stub: false, diagnostic: undefined, removed: false,
      });
      const parentEvents = hasOwn(parsed, 'parent') && parsed.parent !== undefined ? this.reconcileParent(node, parsed.parent) : [];
      const promoted = wasStub ? this.reconcileWaitingChildren(node.ref) : [];
      this.bump(node);
      return { value: publicNode(node), events: [...parentEvents, ...promoted, { type: 'updated' as const, ref: node.ref, revision: node.revision }] };
    });
  }

  /** Backward-friendly verb for adapters which report a provider sighting. */
  observe(observation: TaskObservation): Promise<TaskNode> { return this.upsert(observation); }

  /** Coverage is source evidence, never inferred from the number of retained nodes. */
  async setDiscoveryComplete(rootSessionId: string, complete: boolean): Promise<void> {
    await this.mutate(() => { if (getCoverage(this.store.discoveryComplete, rootSessionId) !== complete) { setCoverage(this.store.discoveryComplete, rootSessionId, complete); this.nextRevision(); } return { value: undefined, events: [] }; });
  }

  /**
   * Withdraw current liveness and stop authority not re-confirmed by one source
   * read. Retained nodes remain historical structure: identity, summary,
   * parentage, lifetime, and transcript navigation are deliberately untouched.
   */
  async expireUnseen(rootSessionId: string, seen: readonly ProviderTaskIdentity[]): Promise<boolean> {
    const identities = new Set(seen.map((identity) => structuralKey(identity.provider, identity.ownerSessionId, identity.providerTaskId, identity.executionId)));
    return this.mutate(() => {
      const events: TaskRegistryEvent[] = [];
      for (const node of this.store.nodes) {
        if (node.ref.rootSessionId !== rootSessionId || node.removed) continue;
        const identity = structuralKey(node.identity.provider, node.identity.ownerSessionId, node.identity.providerTaskId, node.identity.executionId);
        if (identities.has(identity)) continue;
        const live = node.observation === 'live';
        const stopCapable = node.control.canStop || node.control.stopScope !== 'unknown';
        if (!live && !stopCapable) continue;
        if (live) node.observation = 'unknown';
        node.control = { canStop: false, canOpenTranscript: node.control.canOpenTranscript, stopScope: 'unknown' };
        this.bump(node);
        events.push({ type: 'updated', ref: node.ref, revision: node.revision });
      }
      return { value: events.length > 0, events, persist: events.length > 0 };
    });
  }

  async remove(ref: TaskRef): Promise<boolean> {
    return this.mutate(() => {
      const index = this.store.nodes.findIndex((node) => sameRef(node.ref, ref) && !node.removed);
      if (index < 0) return { value: false, events: [] };
      const node = this.store.nodes[index]!;
      if (this.store.nodes.some((candidate) => candidate.parent?.kind === 'task' && sameRef(candidate.parent.ref, ref))) {
        node.stub = true; node.control = { canStop: false, canOpenTranscript: false, stopScope: 'unknown' };
        node.observation = 'unknown'; node.parentage = 'unresolved'; this.bump(node);
        return { value: true, events: [{ type: 'updated' as const, ref, revision: node.revision }] };
      }
      node.removed = true;
      const revision = this.nextRevision();
      return { value: true, events: [{ type: 'removed' as const, ref, revision }] };
    });
  }

  get(ref: TaskRef): TaskNode | undefined {
    this.assertReady();
    const node = this.store.nodes.find((candidate) => sameRef(candidate.ref, ref) && !candidate.removed);
    return node && publicNode(node);
  }

  /** Resolve provider-qualified durable identity without exposing registry internals. */
  find(rootSessionId: string, identity: ProviderTaskIdentity): TaskNode | undefined {
    this.assertReady();
    const node = this.findIdentity(rootSessionId, identityOf(identity));
    return node && !node.removed ? publicNode(node) : undefined;
  }

  /** Current source-coverage truth without allocating a client pagination snapshot. */
  discoveryComplete(rootSessionId: string): boolean {
    this.assertReady();
    return getCoverage(this.store.discoveryComplete, rootSessionId) ?? false;
  }

  list(rootSessionId: string, options: { limit?: number; cursor?: string } = {}): { nodes: TaskNode[]; snapshotRevision: string; nextCursor?: string; discoveryComplete: boolean } {
    this.assertReady();
    if (options.limit !== undefined && (!Number.isFinite(options.limit) || !Number.isInteger(options.limit) || options.limit < 1)) throw new RangeError('Task page limit must be a positive finite integer.');
    const limit = Math.min(options.limit ?? DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
    let snapshot: Snapshot; let offset = 0; let id: string;
    if (options.cursor) {
      const cursor = decodeCursor(options.cursor);
      snapshot = this.snapshots.get(cursor.id)!;
      if (!snapshot || snapshot.root !== rootSessionId || snapshot.expiresAt <= this.now() || cursor.offset > snapshot.nodes.length) throw new TaskRegistryError('Task snapshot expired.', 'TaskSnapshotExpired');
      offset = cursor.offset; id = cursor.id;
    } else {
      id = this.newId();
      snapshot = { root: rootSessionId, expiresAt: this.now() + this.snapshotTtlMs, nodes: this.store.nodes.filter((node) => node.ref.rootSessionId === rootSessionId && !node.removed).map(publicNode), revision: String(this.store.nextRevision), discoveryComplete: getCoverage(this.store.discoveryComplete, rootSessionId) ?? false };
      this.snapshots.set(id, snapshot);
      while (this.snapshots.size > MAX_SNAPSHOTS) this.snapshots.delete(this.snapshots.keys().next().value!);
    }
    const data = snapshot.nodes.slice(offset, offset + limit).map(clone);
    const nextOffset = offset + data.length;
    return { nodes: data, snapshotRevision: snapshot.revision, ...(nextOffset < snapshot.nodes.length ? { nextCursor: encodeCursor(id, nextOffset) } : {}), discoveryComplete: snapshot.discoveryComplete };
  }

  /** Resolve a read-only provider route and one bounded page of its ancestry. */
  resolveTranscript(ref: TaskRef, options: { limit?: number; cursor?: string } = {}): TaskTranscriptResolution | undefined {
    this.assertReady();
    if (options.limit !== undefined && (!Number.isFinite(options.limit) || !Number.isInteger(options.limit) || options.limit < 1)) throw new RangeError('Lineage page limit must be a positive finite integer.');
    const node = this.store.nodes.find((candidate) => sameRef(candidate.ref, ref) && !candidate.removed);
    if (!node) return undefined;
    const target = canonicalTranscriptTarget(node);
    if (!target) return undefined;
    const limit = Math.min(options.limit ?? DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
    let snapshot: LineageSnapshot;
    let offset = 0;
    let id: string;
    if (options.cursor) {
      const cursor = decodeCursor(options.cursor);
      snapshot = this.lineageSnapshots.get(cursor.id)!;
      if (!snapshot || !sameRef(snapshot.ref, ref) || snapshot.expiresAt <= this.now() || cursor.offset > snapshot.nodes.length) throw new TaskRegistryError('Task lineage snapshot expired.', 'TaskSnapshotExpired');
      offset = cursor.offset;
      id = cursor.id;
    } else {
      id = this.newId();
      snapshot = { ref: clone(ref), expiresAt: this.now() + this.snapshotTtlMs, nodes: this.lineage(node) };
      this.lineageSnapshots.set(id, snapshot);
      while (this.lineageSnapshots.size > MAX_SNAPSHOTS) this.lineageSnapshots.delete(this.lineageSnapshots.keys().next().value!);
    }
    const nodes = snapshot.nodes.slice(offset, offset + limit).map(clone);
    const nextOffset = offset + nodes.length;
    return { node: publicNode(node), target, lineage: { nodes, ...(nextOffset < snapshot.nodes.length ? { nextCursor: encodeCursor(id, nextOffset) } : {}) } };
  }

  /** Strict cached evidence only; callers must not trigger discovery for a permission. */
  findClaudeSidecarTask(rootSessionId: string, agentId: string): TaskNode | undefined {
    this.assertReady();
    const matches = this.store.nodes.filter((node) => !node.removed && node.ref.rootSessionId === rootSessionId && node.provider === 'claude' && node.ownerSessionId === rootSessionId && node.identity.providerTaskId === agentId && node.transcript?.sessionId === rootSessionId && node.transcript.agentId === agentId);
    return matches.length === 1 ? publicNode(matches[0]!) : undefined;
  }

  private async mutate<T>(operation: () => { value: T; events: TaskRegistryEvent[]; persist?: boolean }): Promise<T> {
    this.assertReady();
    this.mutated = true;
    let resolve!: (value: T) => void; let reject!: (reason?: unknown) => void;
    const result = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    const run = async () => {
      const before = clone(this.store);
      this.store = clone(before);
      try {
        const { value, events, persist = true } = operation();
        const working = this.store;
        this.store = before; // callers cannot observe an uncommitted mutation.
        if (!persist) { resolve(value); return; }
        await this.persist(this.path, JSON.stringify(working));
        this.store = working;
        for (const event of events) for (const listener of this.listeners) { try { listener(clone(event)); } catch { /* listeners cannot undo durable publication */ } }
        resolve(value);
      } catch (error) { this.store = before; reject(error); }
    };
    this.serial = this.serial.then(run, run);
    return result;
  }

  private newNode(root: string, identity: ProviderTaskIdentity, summary: TaskSummary, stub: boolean): PersistedNode {
    if (!Number.isSafeInteger(this.store.nextTaskId) || this.store.nextTaskId >= Number.MAX_SAFE_INTEGER) throw new RangeError('Task registry task-key counter exhausted.');
    const ref = { rootSessionId: root, taskKey: `task-${this.store.nextTaskId++}` };
    return { ref, identity, parent: null, parentage: 'unresolved', summary: clone(summary), provider: identity.provider,
      ...(identity.ownerSessionId ? { ownerSessionId: identity.ownerSessionId } : {}), ...(identity.executionId !== null ? { executionId: identity.executionId } : {}), lifetime: 'unknown', relationToOwnerTurn: 'unknown', observation: 'unknown',
      control: { canStop: false, canOpenTranscript: false, stopScope: 'unknown' }, revision: '0', stub };
  }
  private lineage(node: PersistedNode): TaskNode[] {
    const result: TaskNode[] = [];
    let current: PersistedNode | undefined = node;
    const seen = new Set<string>();
    while (current) {
      const key = structuralKey(current.ref.rootSessionId, current.ref.taskKey);
      if (seen.has(key)) break;
      seen.add(key);
      result.push(publicNode(current));
      const parent: TaskParent = current.parent;
      current = parent?.kind === 'task' ? this.store.nodes.find((candidate) => sameRef(candidate.ref, parent.ref) && !candidate.removed) : undefined;
    }
    return result.reverse();
  }
  private findIdentity(root: string, identity: ProviderTaskIdentity): PersistedNode | undefined { return this.store.nodes.find((node) => node.ref.rootSessionId === root && sameIdentity(node.identity, identity)); }
  private bump(node: PersistedNode): void { node.revision = this.nextRevision(); }
  private nextRevision(): string { if (!Number.isSafeInteger(this.store.nextRevision) || this.store.nextRevision >= Number.MAX_SAFE_INTEGER) throw new RangeError('Task registry revision counter exhausted.'); return String(++this.store.nextRevision); }
  private reconcileParent(node: PersistedNode, parent: ObservedTaskParent): TaskRegistryEvent[] {
    node.parent = null; node.parentage = 'unresolved'; delete node.diagnostic;
    if (!parent) return [];
    if (parent.kind === 'session') { if (parent.sessionId !== node.ref.rootSessionId) { node.diagnostic = 'cross-root-parent'; return []; } node.parent = { kind: 'session', sessionId: parent.sessionId }; node.parentage = 'verified'; return []; }
    if (parent.rootSessionId !== node.ref.rootSessionId) { node.diagnostic = 'cross-root-parent'; return []; }
    let ancestor = this.findIdentity(parent.rootSessionId, identityOf(parent.identity));
    const events: TaskRegistryEvent[] = [];
    if (!ancestor) { ancestor = this.newNode(parent.rootSessionId, identityOf(parent.identity), stubSummary(parent.identity.providerTaskId), true); this.store.nodes.push(ancestor); this.bump(ancestor); events.push({ type: 'updated', ref: ancestor.ref, revision: ancestor.revision }); }
    if (ancestor.removed) { ancestor.removed = false; ancestor.stub = true; ancestor.parent = null; ancestor.parentage = 'unresolved'; ancestor.control = { canStop: false, canOpenTranscript: false, stopScope: 'unknown' }; ancestor.observation = 'unknown'; this.bump(ancestor); events.push({ type: 'updated', ref: ancestor.ref, revision: ancestor.revision }); }
    if (sameRef(ancestor.ref, node.ref) || this.wouldCycle(ancestor.ref, node.ref)) { node.diagnostic = 'cycle'; return events; }
    node.parent = { kind: 'task', ref: ancestor.ref }; node.parentage = ancestor.stub ? 'unresolved' : 'verified';
    return events;
  }
  private wouldCycle(parent: TaskRef, child: TaskRef): boolean {
    let current: TaskRef | undefined = parent; const seen = new Set<string>();
    while (current) { const key = structuralKey(current.rootSessionId, current.taskKey); if (key === structuralKey(child.rootSessionId, child.taskKey)) return true; if (seen.has(key)) return true; seen.add(key); const currentRef: TaskRef = current; const node = this.store.nodes.find((candidate) => sameRef(candidate.ref, currentRef)); current = node?.parent?.kind === 'task' ? node.parent.ref : undefined; }
    return false;
  }
  private reconcileWaitingChildren(parent: TaskRef): TaskRegistryEvent[] {
    const events: TaskRegistryEvent[] = [];
    for (const child of this.store.nodes) if (child.parent?.kind === 'task' && sameRef(child.parent.ref, parent) && child.parentage === 'unresolved') {
      child.parentage = 'verified'; this.bump(child); events.push({ type: 'updated', ref: child.ref, revision: child.revision });
    }
    return events;
  }
  private assertReady(): void {
    if (this.loading || !this.initialized) throw new Error('Task registry must load successfully before use.');
  }
}

function identityOf(value: ProviderTaskIdentity): ProviderTaskIdentity { return { provider: value.provider, ...(value.ownerSessionId ? { ownerSessionId: value.ownerSessionId } : {}), providerTaskId: value.providerTaskId, executionId: value.executionId }; }
function sameIdentity(a: ProviderTaskIdentity, b: ProviderTaskIdentity): boolean { return a.provider === b.provider && a.ownerSessionId === b.ownerSessionId && a.providerTaskId === b.providerTaskId && a.executionId === b.executionId; }
function sameRef(a: TaskRef, b: TaskRef): boolean { return a.rootSessionId === b.rootSessionId && a.taskKey === b.taskKey; }
function publicNode(node: PersistedNode): TaskNode { const { identity: _identity, stub: _stub, diagnostic: _diagnostic, removed: _removed, ...result } = clone(node); return result; }
function canonicalTranscriptTarget(node: PersistedNode): TaskTranscriptTarget | undefined {
  const transcript = node.transcript;
  if (!transcript || !node.control.canOpenTranscript) return undefined;
  if (node.provider === 'claude' && node.ownerSessionId === node.ref.rootSessionId && transcript.sessionId === node.ref.rootSessionId && transcript.agentId === node.identity.providerTaskId) return { provider: 'claude', sessionId: transcript.sessionId, agentId: transcript.agentId };
  if (node.provider === 'codex' && node.ownerSessionId === node.ref.rootSessionId && transcript.sessionId === transcript.threadId && transcript.threadId === node.identity.providerTaskId) return { provider: 'codex', sessionId: transcript.sessionId, threadId: transcript.threadId };
  return undefined;
}
function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
function stubSummary(taskId: string): TaskSummary { return { taskId, kind: 'subagent', label: 'Unresolved ancestor', state: 'closed', origin: 'transcript' }; }
function parseObservation(value: TaskObservation): TaskObservation { const parsed = observationSchema.safeParse(value); if (!parsed.success) throw new TypeError('Task observations require valid provider-qualified evidence and explicit nonempty execution identity (null means unknown).'); return parsed.data as TaskObservation; }
function safeCoverageMap(source?: Record<string, boolean>): Record<string, boolean> { const result: Record<string, boolean> = Object.create(null) as Record<string, boolean>; for (const key of Object.keys(source ?? {})) setCoverage(result, key, source![key]!); return result; }
function getCoverage(source: Record<string, boolean>, root: string): boolean | undefined { return hasOwn(source, root) ? source[root] : undefined; }
function setCoverage(source: Record<string, boolean>, root: string, complete: boolean): void { Object.defineProperty(source, root, { value: complete, writable: true, enumerable: true, configurable: true }); }
function encodeCursor(id: string, offset: number): string { return Buffer.from(JSON.stringify({ id, offset })).toString('base64url'); }
function decodeCursor(cursor: string): { id: string; offset: number } { try { const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')); if (typeof value.id !== 'string' || !Number.isSafeInteger(value.offset) || value.offset < 0) throw new Error(); return value; } catch { throw new TaskRegistryError('Task snapshot expired.', 'TaskSnapshotExpired'); } }
function validGraph(store: PersistedStore): boolean {
  const refs = new Set<string>(); const identities = new Set<string>(); let maxTaskId = 0; let maxRevision = 0;
  for (const node of store.nodes) {
    const ref = structuralKey(node.ref.rootSessionId, node.ref.taskKey);
    const identity = structuralKey(node.ref.rootSessionId, node.identity.provider, node.identity.ownerSessionId, node.identity.providerTaskId, node.identity.executionId);
    if (refs.has(ref) || identities.has(identity)) return false;
    if (node.provider !== node.identity.provider || node.ownerSessionId !== node.identity.ownerSessionId || node.executionId !== (node.identity.executionId ?? undefined)) return false;
    refs.add(ref); identities.add(identity); maxTaskId = Math.max(maxTaskId, Number(node.ref.taskKey.replace(/^task-/, '')) || 0); maxRevision = Math.max(maxRevision, Number(node.revision));
  }
  if (!Number.isSafeInteger(store.nextTaskId) || !Number.isSafeInteger(store.nextRevision) || !Number.isSafeInteger(maxRevision) || store.nextTaskId <= maxTaskId || store.nextRevision < maxRevision) return false;
  for (const node of store.nodes) {
    if (node.parent?.kind === 'session' && node.parent.sessionId !== node.ref.rootSessionId) return false;
    if (node.parent?.kind === 'task' && (node.parent.ref.rootSessionId !== node.ref.rootSessionId || !refs.has(structuralKey(node.parent.ref.rootSessionId, node.parent.ref.taskKey)) || store.nodes.some((candidate) => sameRef(candidate.ref, node.parent!.kind === 'task' ? node.parent!.ref : node.ref) && candidate.removed))) return false;
    const seen = new Set<string>(); let current: PersistedNode | undefined = node;
    while (current?.parent?.kind === 'task') {
      const parent: TaskParent = current.parent; if (parent.kind !== 'task') break; const ref: TaskRef = parent.ref; const key = structuralKey(ref.rootSessionId, ref.taskKey);
      if (seen.has(key)) return false; seen.add(key);
      current = store.nodes.find((candidate) => sameRef(candidate.ref, ref));
    }
  }
  return true;
}
function structuralKey(...parts: unknown[]): string { return JSON.stringify(parts); }
function hasOwn(value: object, key: PropertyKey): boolean { return Object.prototype.hasOwnProperty.call(value, key); }
function isMissing(error: unknown): boolean { return typeof error === 'object' && error !== null && 'code' in error && (error as { code?: string }).code === 'ENOENT'; }
async function atomicWrite(path: string, contents: string): Promise<void> { await mkdir(dirname(path), { recursive: true }); const temp = `${path}.${randomUUID()}.tmp`; try { await writeFile(temp, contents, 'utf8'); await rename(temp, path); } catch (error) { await unlink(temp).catch(() => {}); throw error; } }
