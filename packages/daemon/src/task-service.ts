// Provider-independent, read-only reconciliation over the durable task registry.
import type { TaskNode, TaskRef, TaskTranscriptResolution } from '@sessionplane/protocol';

import { TaskRegistry, type ProviderTaskIdentity, type TaskObservation, type TaskRegistryEvent } from './task-registry.js';

export interface TaskDiscoveryResult {
  observations: TaskObservation[];
  discoveryComplete: boolean;
}

export type TaskDiscovery = (rootSessionId: string) => Promise<TaskDiscoveryResult>;
export type TaskListResult = ReturnType<TaskRegistry['list']>;

/**
 * Serializes changes within a root while leaving unrelated roots independent.
 * It intentionally never infers removal or terminal state from a missing row:
 * a bounded/historical provider read is evidence only for what it returned.
 */
export class TaskService {
  private readonly tails = new Map<string, Promise<void>>();
  private readonly refreshing = new Map<string, Promise<void>>();
  private readonly listeners = new Set<(event: TaskRegistryEvent) => void>();
  private readonly unsubscribeRegistry: () => void;
  private closed = false;

  constructor(private readonly registry: TaskRegistry, private readonly discover: TaskDiscovery) {
    this.unsubscribeRegistry = registry.subscribe((event) => {
      for (const listener of this.listeners) { try { listener(clone(event)); } catch { /* subscribers cannot affect publication */ } }
    });
  }

  subscribe(listener: (event: TaskRegistryEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  dispose(): void { this.closed = true; this.unsubscribeRegistry(); this.listeners.clear(); }

  /** Stop accepting work and wait for already accepted root transactions. */
  async close(): Promise<void> {
    this.closed = true;
    await Promise.all([...this.tails.values()]);
    this.unsubscribeRegistry(); this.listeners.clear();
  }

  /** Coalesce callers which request the same root's reconciliation. */
  refresh(rootSessionId: string): Promise<void> {
    this.assertOpen();
    const current = this.refreshing.get(rootSessionId);
    if (current) return current;
    const refresh = this.enqueue(rootSessionId, async () => {
      let result: TaskDiscoveryResult;
      try { result = await this.discover(rootSessionId); }
      catch (error) {
        // A source failure is also absence of current liveness evidence. It
        // never infers removal or closure, but it must withdraw stop authority.
        await this.registry.expireUnseen(rootSessionId, []);
        // A failed source never leaves future fresh reads labelled complete.
        if (this.registry.discoveryComplete(rootSessionId)) await this.registry.setDiscoveryComplete(rootSessionId, false);
        throw error;
      }
      try {
        const observations = result.observations.map((raw) => {
          if (raw.rootSessionId !== rootSessionId) throw new TypeError('Task discovery returned an observation for a different root.');
          return this.reconcileEvidence(raw, result.discoveryComplete);
        });
        // A missing row is not removal or terminal evidence. It is, however,
        // insufficient evidence to retain a live observation or stop handle.
        await this.registry.expireUnseen(rootSessionId, observations);
        const changed = observations.filter((observation) => !this.isNoop(observation));
        const coverage = this.registry.discoveryComplete(rootSessionId);
        // Avoid a durable false→true coverage churn for an unchanged complete scan.
        // Once mutation starts, false is committed first so failed reconciliation
        // cannot leave an incomplete projection advertised as complete.
        if (changed.length && coverage) await this.registry.setDiscoveryComplete(rootSessionId, false);
        for (const observation of changed) await this.registry.observe(observation);
        if (this.registry.discoveryComplete(rootSessionId) !== result.discoveryComplete) await this.registry.setDiscoveryComplete(rootSessionId, result.discoveryComplete);
      } catch (error) {
        if (this.registry.discoveryComplete(rootSessionId)) await this.registry.setDiscoveryComplete(rootSessionId, false);
        throw error;
      }
    });
    this.refreshing.set(rootSessionId, refresh);
    void refresh.finally(() => { if (this.refreshing.get(rootSessionId) === refresh) this.refreshing.delete(rootSessionId); }).catch(() => undefined);
    return refresh;
  }

  /** A first page is a reconciled view; cursor pages retain their original immutable snapshot. */
  async list(rootSessionId: string, options: { limit?: number; cursor?: string } = {}): Promise<TaskListResult> {
    this.assertOpen();
    if (options.cursor) return this.registry.list(rootSessionId, options);
    await this.refresh(rootSessionId);
    return this.registry.list(rootSessionId, options);
  }

  /** Reads wait for any transaction already underway, but do not start discovery. */
  async get(ref: TaskRef): Promise<TaskNode | undefined> {
    this.assertOpen();
    await this.waitForRoot(ref.rootSessionId);
    return this.registry.get(ref);
  }

  async resolveTranscript(ref: TaskRef, options: { limit?: number; cursor?: string } = {}): Promise<TaskTranscriptResolution | undefined> {
    this.assertOpen();
    await this.waitForRoot(ref.rootSessionId);
    return this.registry.resolveTranscript(ref, options);
  }

  /** Cached-only mapping keeps permission delivery synchronous and non-resurrecting. */
  permissionTask(rootSessionId: string, provider: string, agentId: string | undefined): TaskRef | undefined {
    this.assertOpen();
    if (provider !== 'claude' || agentId === undefined) return undefined;
    return this.registry.findClaudeSidecarTask(rootSessionId, agentId)?.ref;
  }

  /** Explicit provider removal shares the root transaction and lets the registry retain ancestor stubs. */
  async remove(ref: TaskRef): Promise<boolean> {
    this.assertOpen();
    return this.enqueue(ref.rootSessionId, () => this.registry.remove(ref));
  }

  /** Resolve and remove under one root transaction, so an in-flight scan cannot revive it. */
  async removeByIdentity(rootSessionId: string, identity: ProviderTaskIdentity): Promise<boolean> {
    this.assertOpen();
    return this.enqueue(rootSessionId, async () => {
      const node = this.registry.find(rootSessionId, identity);
      return node === undefined ? false : this.registry.remove(node.ref);
    });
  }

  private enqueue<T>(root: string, work: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(root) ?? Promise.resolve();
    const operation = previous.then(work, work);
    const tail = operation.then(() => undefined, () => undefined);
    this.tails.set(root, tail);
    void tail.finally(() => { if (this.tails.get(root) === tail) this.tails.delete(root); }).catch(() => undefined);
    return operation;
  }

  private async waitForRoot(root: string): Promise<void> { await (this.tails.get(root) ?? Promise.resolve()); }

  private reconcileEvidence(raw: TaskObservation, complete: boolean): TaskObservation {
    const existing = this.registry.find(raw.rootSessionId, raw);
    if (!existing) return raw;
    // Historical/bounded reads must not turn an already evidenced live task into
    // a terminal task.  Keep durable descriptive facts, but do not retain liveness
    // or stop authority when the current source did not re-confirm either.
    const historicalClose = raw.observation === 'historical' && raw.summary.state === 'closed' && existing.summary.state !== 'closed';
    const withHistoricalSafety = {
      ...raw,
      ...(historicalClose ? { summary: existing.summary } : {}),
    };
    if (complete) return withHistoricalSafety;
    return {
      ...withHistoricalSafety,
      ...(raw.lifetime === undefined ? { lifetime: existing.lifetime } : {}),
      ...(raw.lifetime === 'unknown' ? { lifetime: existing.lifetime } : {}),
      ...(raw.relationToOwnerTurn === undefined || raw.relationToOwnerTurn === 'unknown' ? { relationToOwnerTurn: existing.relationToOwnerTurn } : {}),
      ...(raw.transcript === undefined && existing.transcript ? { transcript: existing.transcript } : {}),
      // Missing current evidence always expires potentially unsafe claims.
      ...(raw.observation === undefined ? { observation: 'unknown' } : {}),
      ...(raw.control === undefined ? { control: { canStop: false, canOpenTranscript: false, stopScope: 'unknown' } } : {}),
    };
  }

  private isNoop(observation: TaskObservation): boolean {
    const node = this.registry.find(observation.rootSessionId, observation);
    if (!node) return false;
    const expected = {
      summary: observation.summary, provider: observation.provider, ownerSessionId: observation.ownerSessionId,
      executionId: observation.executionId ?? undefined, turnId: observation.turnId,
      lifetime: observation.lifetime ?? 'unknown', relationToOwnerTurn: observation.relationToOwnerTurn ?? 'unknown',
      observation: observation.observation ?? 'unknown',
      control: observation.control ?? { canStop: false, canOpenTranscript: false, stopScope: 'unknown' as const },
      transcript: observation.transcript,
    };
    if (!same(node.summary, expected.summary) || node.provider !== expected.provider || node.ownerSessionId !== expected.ownerSessionId || node.executionId !== expected.executionId || node.turnId !== expected.turnId || node.lifetime !== expected.lifetime || node.relationToOwnerTurn !== expected.relationToOwnerTurn || node.observation !== expected.observation || !same(node.control, expected.control) || !same(node.transcript, expected.transcript)) return false;
    if (observation.parent === undefined) return true;
    if (observation.parent === null) return node.parent === null && node.parentage === 'unresolved';
    if (observation.parent.kind === 'session') return node.parent?.kind === 'session' && node.parent.sessionId === observation.parent.sessionId && node.parentage === 'verified';
    const parent = this.registry.find(observation.parent.rootSessionId, observation.parent.identity);
    return !!parent && node.parent?.kind === 'task' && same(node.parent.ref, parent.ref);
  }

  private assertOpen(): void { if (this.closed) throw new Error('Task service is closed.'); }
}

function same(a: unknown, b: unknown): boolean { return JSON.stringify(a) === JSON.stringify(b); }
function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
