import type { ChatItem } from '@sessionplane/protocol';
import { summarizeChain } from '@sessionplane/transcript';

import { loadCodexPage } from './codex-history.js';
import { codexItemToChatItem, codexThreadToChatItems } from './codex-items.js';
import { traceFeedUserItem } from './latency-trace.js';
import {
  CodexAppServerTransport,
  CodexRpcError,
  type CodexNotification,
} from './runners/codex-app-server.js';

export interface CodexFeedEvents {
  onAppend(item: ChatItem): void;
  onReplace(item: ChatItem): void;
}

export interface CodexFeedOptions {
  codexHome?: string;
  initialPageSize?: number;
  /** Only a newly created thread may lack a persisted rollout (-32600 is otherwise ambiguous). */
  allowUnpersistedThread?: boolean;
  transportFactory?: (onNotification: (notification: CodexNotification) => void) => CodexAppServerTransport;
}

function object(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
}

function text(value: unknown): string { return typeof value === 'string' ? value : ''; }

const CHILD_PAGE_SIZE = 200;
const MAX_CHILD_HYDRATIONS = 4;

interface ChildThread {
  items: ChatItem[];
  rawItems: Map<string, Record<string, unknown>>;
  rawVersions: Map<string, number>;
  /** Real thread metadata, deliberately absent until Codex returns it. */
  name?: string | undefined;
  agentType?: string | undefined;
  model?: string | undefined;
  startedAt?: string | undefined;
  earlierCursor?: string | undefined;
  revision: number;
  hydrated: boolean;
  hydrating: boolean;
  refreshQueued: boolean;
  /** Absent for cold history, whose recorded status must be preserved. */
  runtimeStatus?: 'pending' | 'ok' | 'error' | undefined;
  waiters: Array<() => void>;
}

function isUnpersistedThreadError(error: unknown): boolean {
  return error instanceof CodexRpcError && error.code === -32600;
}

/** Provider-neutral history feed with paged hydration and incremental live items. */
export class CodexFeed {
  private readonly listeners = new Set<CodexFeedEvents>();
  private readonly transportFactory: NonNullable<CodexFeedOptions['transportFactory']>;
  private transport: CodexAppServerTransport | undefined;
  private items: ChatItem[] = [];
  private startPromise: Promise<ChatItem[]> | undefined;
  private readonly initialPageSize: number | undefined;
  private refreshPromise: Promise<void> | undefined;
  private refreshQueued = false;
  private disposed = false;
  private revision = 0;
  private earlierCursor: string | undefined;
  private allowUnpersistedThread: boolean;
  private readonly rawItems = new Map<string, Record<string, unknown>>();
  /** Child thread id -> parent subAgentActivity item ids. */
  private readonly childOwners = new Map<string, Set<string>>();
  /** Backward-page cards are not in `items`, but still need live replacements. */
  private readonly pagedItems = new Map<string, ChatItem>();
  private readonly children = new Map<string, ChildThread>();
  private readonly queuedChildHydrations = new Set<string>();
  private childHydrations = 0;

  constructor(readonly sessionId: string, options: CodexFeedOptions = {}) {
    this.initialPageSize = options.initialPageSize;
    this.allowUnpersistedThread = options.allowUnpersistedThread === true;
    this.transportFactory = options.transportFactory ?? ((onNotification) => new CodexAppServerTransport({
      onNotification,
      ...(options.codexHome === undefined ? {} : { env: { CODEX_HOME: options.codexHome } }),
    }));
  }

  get listenerCount(): number {
    return this.listeners.size;
  }

  /** Codex history uses opaque cursors instead of transcript byte offsets. */
  get snapshotStartOffset(): undefined {
    return undefined;
  }

  get snapshotEarlierCursor(): string | undefined { return this.earlierCursor; }

  async loadEarlier(cursor: string, limit = 200): Promise<{ items: ChatItem[]; earlierCursor?: string }> {
    if (this.transport === undefined) throw new Error('feed not started');
    const page = await loadCodexPage((method, params) => this.transport!.request(method, params), this.sessionId, cursor, limit);
    return { ...page, items: await this.hydrateNested(page.items) };
  }

  /** Hydrate the bounded child previews in a backward page before it is sent. */
  async hydrateNested(items: ChatItem[]): Promise<ChatItem[]> {
    await Promise.all(items.flatMap(item => {
      if (item.kind !== 'subagent' || item.agentId === undefined) return [];
      this.ensureChild(item.agentId, item.id);
      return [this.waitForChild(item.agentId)];
    }));
    return items.map(item => {
      const decorated = this.decorateSubagent(item);
      if (decorated.kind === 'subagent' && decorated.agentId !== undefined) this.pagedItems.set(decorated.id, decorated);
      return decorated;
    });
  }

  start(): Promise<ChatItem[]> {
    if (this.startPromise !== undefined) return this.startPromise;
    if (this.transport !== undefined) return Promise.resolve(this.items);
    const starting = this.initialize();
    this.startPromise = starting;
    const clear = (): void => { if (this.startPromise === starting) this.startPromise = undefined; };
    void starting.then(clear, clear);
    return starting;
  }

  private async initialize(): Promise<ChatItem[]> {
    if (this.transport !== undefined) return this.items;
    this.disposed = false;
    const transport = this.transportFactory((notification) => this.onNotification(notification));
    this.transport = transport;
    try {
      await transport.connect();
      const revision = this.revision;
      const initial = await this.readItems(transport);
      if (this.disposed || this.transport !== transport) return [];
      if (revision === this.revision) this.items = initial.map(item => this.decorateSubagent(item));
      else {
        const live = new Map(this.items.map(item => [item.id, item]));
        this.items = [...initial.map(item => live.get(item.id) ?? this.decorateSubagent(item)),
          ...this.items.filter(item => !initial.some(snapshot => snapshot.id === item.id))];
      }
      this.registerKnownSubagents();
      return this.items;
    } catch (error) {
      transport.close();
      if (this.transport === transport) this.transport = undefined;
      throw error;
    }
  }

  subscribe(events: CodexFeedEvents): () => void {
    this.listeners.add(events);
    return () => this.listeners.delete(events);
  }

  /** Explicit refresh hook, also used by app-server notifications. */
  async refresh(): Promise<void> {
    if (this.refreshPromise !== undefined) {
      this.refreshQueued = true;
      return this.refreshPromise;
    }
    this.refreshPromise = (async () => {
      do {
        this.refreshQueued = false;
        const transport = this.transport;
        if (transport === undefined || this.disposed) return;
        const revision = this.revision;
        const next = await this.readItems(transport);
        if (this.disposed) return;
        if (revision !== this.revision) continue;
        const decorated = next.map(item => this.decorateSubagent(item));
        this.publishDiff(decorated);
        this.items = decorated;
        this.registerKnownSubagents();
      } while (this.refreshQueued);
    })();
    try {
      await this.refreshPromise;
    } finally {
      this.refreshPromise = undefined;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.startPromise = undefined;
    this.transport?.close();
    this.transport = undefined;
    this.listeners.clear();
    this.items = [];
    this.rawItems.clear();
    this.childOwners.clear();
    this.pagedItems.clear();
    for (const child of this.children.values()) for (const resolve of child.waiters.splice(0)) resolve();
    this.children.clear();
    this.queuedChildHydrations.clear();
    this.earlierCursor = undefined;
  }

  private async readItems(transport: CodexAppServerTransport): Promise<ChatItem[]> {
    try {
      try {
        const beforeRead = [...this.items];
        const page = await loadCodexPage(async (method, params) => {
          const revision = this.revision;
          const response = await transport.request(method, params);
          const entries = object(response)['data'];
          if (!this.disposed && this.transport === transport && Array.isArray(entries)) for (const entry of entries) {
            const raw = object(object(entry)['item']);
            if (typeof raw['id'] === 'string' && (revision === this.revision || !this.rawItems.has(raw['id']))) this.rawItems.set(raw['id'], raw);
          }
          return response;
        }, this.sessionId, undefined, this.initialPageSize);
        if (!this.disposed && this.transport === transport) this.earlierCursor = page.earlierCursor;
        // A latest-page reconciliation must not discard history already shown.
        const latestIds = new Set(page.items.map(item => item.id));
        return [...beforeRead.filter(item => !latestIds.has(item.id)), ...page.items];
      } catch (error) {
        if (!(error instanceof CodexRpcError) || error.code !== -32601) throw error;
      }
      const result = object(await transport.request('thread/read', {
        threadId: this.sessionId,
        includeTurns: true,
      }));
      const turns = object(result['thread'])['turns'];
      if (Array.isArray(turns)) for (const turn of turns) {
        const items = object(turn)['items'];
        if (Array.isArray(items)) for (const raw of items) {
          const item = object(raw);
          if (typeof item['id'] === 'string' && !this.rawItems.has(item['id'])) this.rawItems.set(item['id'], item);
        }
      }
      return codexThreadToChatItems(result['thread']);
    } catch (error) {
      // A fresh thread lives only in its runner's app-server process until the
      // first turn creates a rollout. A separate history connection cannot read
      // it yet, but should stay connected so the post-turn refresh can succeed.
      if (this.allowUnpersistedThread && this.items.length === 0) {
        if (isUnpersistedThreadError(error)) return [];
        if (error instanceof CodexRpcError && error.code === -32601) {
          // Some backends cannot list turns until the first rollout exists.
          // Confirm the fresh thread itself is readable before treating its
          // unavailable history as empty; an unsupported thread/read must fail.
          const metadata = object(await transport.request('thread/read', {
            threadId: this.sessionId, includeTurns: false,
          }));
          const thread = object(metadata['thread']);
          if (thread['id'] === this.sessionId && Array.isArray(thread['turns']) && thread['turns'].length === 0) return [];
        }
      }
      throw error;
    }
  }

  private onNotification(notification: CodexNotification): void {
    if (this.disposed) return;
    if (['warning', 'error', 'deprecationNotice', 'configWarning'].includes(notification.method)) {
      const params = object(notification.params);
      if (typeof params['threadId'] === 'string' && params['threadId'] !== this.sessionId) return;
      // Keep notice detail and malformed payloads for the common mapper: known
      // messages become readable system text; unknown shapes remain inspectable.
      this.upsert({ ...params, type: notification.method, id: `codex-notice-${this.revision}` });
      return;
    }
    if (!notification.method.startsWith('thread/') &&
        !notification.method.startsWith('turn/') &&
        !notification.method.startsWith('item/')) return;
    const params = object(notification.params);
    const notifiedThreadId = typeof params['threadId'] === 'string' ? params['threadId'] : undefined;
    const child = notifiedThreadId === undefined ? undefined : this.children.get(notifiedThreadId);
    if (notifiedThreadId !== undefined && notifiedThreadId !== this.sessionId && child === undefined) return;
    const method = notification.method;
    const raw = object(params['item']);
    if (child !== undefined) {
      this.onChildNotification(notifiedThreadId!, child, method, params, raw);
      return;
    }
    if (method === 'turn/completed' || (method === 'item/started' && raw['type'] === 'userMessage')) this.allowUnpersistedThread = false;
    if ((method === 'item/started' || method === 'item/completed') && typeof raw['id'] === 'string') {
      this.upsert(raw);
      return;
    }
    const id = typeof params['itemId'] === 'string' ? params['itemId'] : undefined;
    const delta = typeof params['delta'] === 'string' ? params['delta'] : undefined;
    if (id !== undefined && delta !== undefined) {
      const previous = this.rawItems.get(id);
      let item: Record<string, unknown>;
      switch (method) {
        case 'item/agentMessage/delta':
        case 'item/plan/delta':
          item = { ...previous, id, type: method.includes('/plan/') ? 'plan' : 'agentMessage',
            text: text(previous?.['text']) + delta };
          break;
        case 'item/reasoning/textDelta':
        case 'item/reasoning/summaryTextDelta': {
          const summary = method.includes('/summary');
          const key = summary ? 'summary' : 'content';
          const values: unknown[] = Array.isArray(previous?.[key]) ? [...previous[key]] : [];
          const rawIndex = params[summary ? 'summaryIndex' : 'contentIndex'];
          const index = typeof rawIndex === 'number' && Number.isInteger(rawIndex) && rawIndex >= 0 && rawIndex < 10000 ? rawIndex : 0;
          values[index] = text(values[index]) + delta;
          item = { ...previous, id, type: 'reasoning', [key]: values };
          break;
        }
        case 'item/commandExecution/outputDelta':
          item = { ...previous, id, type: 'commandExecution', status: previous?.['status'] ?? 'inProgress',
            aggregatedOutput: text(previous?.['aggregatedOutput']) + delta };
          break;
        case 'item/fileChange/outputDelta':
          item = { ...previous, id, type: 'fileChange', status: previous?.['status'] ?? 'inProgress',
            aggregatedOutput: text(previous?.['aggregatedOutput']) + delta };
          break;
        default: return;
      }
      this.upsert(item);
      return;
    }
    // Refresh only at a persistence boundary, never once per streaming token.
    if (method === 'turn/completed') void this.refresh().catch((error) => {
      if (process.env['SESSIONPLANE_DEBUG_RUNNER'] === '1') console.error(`[codex-feed] ${String(error)}`);
    });
  }

  private upsert(raw: Record<string, unknown>): void {
    const id = raw['id'] as string;
    this.rawItems.set(id, raw);
    this.revision++;
    this.registerSubagent(raw);
    const previous = this.items.find((item) => item.id === id);
    const next = this.decorateSubagent(codexItemToChatItem(raw, id, previous?.timestamp));
    if (previous === undefined) this.items.push(next);
    else this.items[this.items.indexOf(previous)] = next;
    if (JSON.stringify(previous) === JSON.stringify(next)) return;
    for (const listener of this.listeners) {
      if (previous === undefined) listener.onAppend(next);
      else listener.onReplace(next);
    }
    if (previous === undefined && next.kind === 'user') {
      const clientId = raw['clientId'];
      traceFeedUserItem({
        feed: this.sessionId,
        itemId: id,
        source: undefined,
        fileMtimeMs: undefined,
        ...(typeof clientId === 'string' ? { clientId } : {}),
      });
    }
  }

  /** Start bounded latest-page reads for child lanes discovered in parent history. */
  private registerKnownSubagents(): void {
    for (const raw of this.rawItems.values()) this.registerSubagent(raw);
  }

  private registerSubagent(raw: Record<string, unknown>): void {
    if (raw['type'] !== 'subAgentActivity' || typeof raw['agentThreadId'] !== 'string' || typeof raw['id'] !== 'string') return;
    const threadId = raw['agentThreadId'];
    this.ensureChild(threadId, raw['id']);
  }

  private ensureChild(threadId: string, ownerId: string): void {
    const owners = this.childOwners.get(threadId) ?? new Set<string>();
    owners.add(ownerId);
    this.childOwners.set(threadId, owners);
    if (!this.children.has(threadId)) {
      this.children.set(threadId, { items: [], rawItems: new Map(), rawVersions: new Map(), revision: 0, hydrated: false, hydrating: false, refreshQueued: false, waiters: [] });
      this.queueChildHydration(threadId);
    } else if (!this.children.get(threadId)!.hydrated) {
      this.queueChildHydration(threadId);
    }
  }

  private waitForChild(threadId: string): Promise<void> {
    const child = this.children.get(threadId);
    if (child === undefined || child.hydrated || this.transport === undefined || this.disposed) return Promise.resolve();
    return new Promise(resolve => {
      child.waiters.push(resolve);
      if (!child.hydrating) this.queueChildHydration(threadId);
    });
  }

  private queueChildHydration(threadId: string): void {
    if (this.disposed || this.transport === undefined) return;
    const child = this.children.get(threadId);
    if (child === undefined) return;
    if (child.hydrating) {
      child.refreshQueued = true;
      return;
    }
    this.queuedChildHydrations.add(threadId);
    this.drainChildHydrations();
  }

  private drainChildHydrations(): void {
    while (this.childHydrations < MAX_CHILD_HYDRATIONS && this.queuedChildHydrations.size > 0) {
      const next = this.queuedChildHydrations.values().next().value as string;
      this.queuedChildHydrations.delete(next);
      const child = this.children.get(next);
      if (child === undefined || child.hydrating) continue;
      child.hydrating = true;
      this.childHydrations++;
      void this.hydrateChild(next).catch((error) => {
        if (process.env['SESSIONPLANE_DEBUG_RUNNER'] === '1') console.error(`[codex-feed] child hydration: ${String(error)}`);
      }).finally(() => {
        child.hydrating = false;
        for (const resolve of child.waiters.splice(0)) resolve();
        this.childHydrations--;
        if (child.refreshQueued) {
          child.refreshQueued = false;
          this.queuedChildHydrations.add(next);
        }
        this.drainChildHydrations();
      });
    }
  }

  /**
   * Child history is intentionally one latest page. A Codex child can be as
   * large as its parent; opening a parent card must never read its whole
   * rollout just to render an inline preview.
   */
  private async hydrateChild(threadId: string): Promise<void> {
    const transport = this.transport;
    const child = this.children.get(threadId);
    if (transport === undefined || child === undefined || this.disposed) return;
    const rawVersions = new Map(child.rawVersions);
    const rawPage = new Map<string, Record<string, unknown>>();
    const page = await loadCodexPage(async (method, params) => {
      const response = await transport.request(method, params);
      const entries = object(response)['data'];
      if (Array.isArray(entries)) for (const entry of entries) {
        const raw = object(object(entry)['item']);
        if (typeof raw['id'] === 'string') rawPage.set(raw['id'], raw);
      }
      return response;
    }, threadId, undefined, CHILD_PAGE_SIZE);
    if (this.disposed || this.transport !== transport || this.children.get(threadId) !== child) return;
    const live = new Map(child.items.map(item => [item.id, item]));
    const latestIds = new Set(page.items.map(item => item.id));
    child.items = [...page.items.map(item => rawVersions.get(item.id) === child.rawVersions.get(item.id) ? item : live.get(item.id) ?? item),
      ...child.items.filter(item => !latestIds.has(item.id))];
    for (const [id, raw] of rawPage) if (rawVersions.get(id) === child.rawVersions.get(id)) child.rawItems.set(id, raw);
    child.earlierCursor = page.earlierCursor;
    child.hydrated = true;

    // Metadata is a small, separate response. It makes a child card say the
    // agent's real title/model when Codex supplies one, without inventing a
    // duration or token total from the time we happened to read it.
    try {
      const result = object(await transport.request('thread/read', { threadId, includeTurns: false }));
      const metadata = object(result['thread']);
      if (this.disposed || this.transport !== transport || this.children.get(threadId) !== child) return;
      const createdAt = metadata['createdAt'];
      child.name = text(metadata['name']) || undefined;
      child.agentType = text(metadata['agentRole']) || text(metadata['agentNickname']) || undefined;
      child.model = text(metadata['model']) || undefined;
      child.startedAt = typeof createdAt === 'number' && Number.isFinite(createdAt)
        ? new Date(createdAt * 1_000).toISOString() : undefined;
    } catch {
      // A just-spawned child is often not readable yet. Its live item deltas
      // still populate the card; a later completion notification retries it.
    }
    this.publishChild(threadId);
  }

  private onChildNotification(
    threadId: string,
    child: ChildThread,
    method: string,
    params: Record<string, unknown>,
    raw: Record<string, unknown>,
  ): void {
    if ((method === 'item/started' || method === 'item/completed') && typeof raw['id'] === 'string') {
      this.upsertChild(threadId, child, raw);
      return;
    }
    const id = typeof params['itemId'] === 'string' ? params['itemId'] : undefined;
    const delta = typeof params['delta'] === 'string' ? params['delta'] : undefined;
    if (id !== undefined && delta !== undefined) {
      const previous = child.rawItems.get(id);
      let item: Record<string, unknown>;
      switch (method) {
        case 'item/agentMessage/delta':
        case 'item/plan/delta':
          item = { ...previous, id, type: method.includes('/plan/') ? 'plan' : 'agentMessage', text: text(previous?.['text']) + delta };
          break;
        case 'item/reasoning/textDelta':
        case 'item/reasoning/summaryTextDelta': {
          const summary = method.includes('/summary');
          const key = summary ? 'summary' : 'content';
          const values: unknown[] = Array.isArray(previous?.[key]) ? [...previous[key]] : [];
          const rawIndex = params[summary ? 'summaryIndex' : 'contentIndex'];
          const index = typeof rawIndex === 'number' && Number.isInteger(rawIndex) && rawIndex >= 0 && rawIndex < 10000 ? rawIndex : 0;
          values[index] = text(values[index]) + delta;
          item = { ...previous, id, type: 'reasoning', [key]: values };
          break;
        }
        case 'item/commandExecution/outputDelta':
          item = { ...previous, id, type: 'commandExecution', status: previous?.['status'] ?? 'inProgress', aggregatedOutput: text(previous?.['aggregatedOutput']) + delta };
          break;
        case 'item/fileChange/outputDelta':
          item = { ...previous, id, type: 'fileChange', status: previous?.['status'] ?? 'inProgress', aggregatedOutput: text(previous?.['aggregatedOutput']) + delta };
          break;
        default: return;
      }
      this.upsertChild(threadId, child, item);
      return;
    }
    if (method === 'turn/started') {
      child.runtimeStatus = 'pending';
      this.publishChild(threadId);
      return;
    }
    if (method === 'turn/completed') {
      child.runtimeStatus = object(params['turn'])['status'] === 'completed' ? 'ok' : 'error';
      this.publishChild(threadId);
      this.queueChildHydration(threadId);
    }
  }

  private upsertChild(threadId: string, child: ChildThread, raw: Record<string, unknown>): void {
    const id = raw['id'] as string;
    child.rawItems.set(id, raw);
    child.revision++;
    child.rawVersions.set(id, child.revision);
    const previous = child.items.find(item => item.id === id);
    const next = codexItemToChatItem(raw, id, previous?.timestamp);
    child.items = previous === undefined
      ? [...child.items, next]
      : child.items.map(item => item === previous ? next : item);
    this.publishChild(threadId);
  }

  private publishChild(threadId: string): void {
    const child = this.children.get(threadId);
    if (child === undefined) return;
    const owners = this.childOwners.get(threadId);
    if (owners === undefined) return;
    const visible = child.earlierCursor === undefined ? child.items : [
      { kind: 'system' as const, id: `codex-child-truncated-${threadId}`, subtype: 'transcript-truncated',
        text: 'Earlier records in this Codex subagent conversation are not loaded.' },
      ...child.items,
    ];
    const summary = summarizeChain(child.items, { startedAt: child.startedAt });
    for (const id of owners) {
      const index = this.items.findIndex(item => item.id === id);
      const previous = this.items[index];
      if (previous?.kind !== 'subagent') continue;
      const next: ChatItem = {
        ...previous,
        ...(child.name === undefined ? {} : { description: child.name }),
        ...(child.agentType === undefined ? {} : { agentType: child.agentType }),
        ...(child.model === undefined ? {} : { model: child.model }),
        ...(child.runtimeStatus === undefined ? {} : { status: child.runtimeStatus }),
        items: visible,
        summary,
      };
      if (JSON.stringify(previous) === JSON.stringify(next)) continue;
      this.items[index] = next;
      for (const listener of this.listeners) listener.onReplace(next);
    }
    for (const [id, previous] of this.pagedItems) {
      if (previous.kind !== 'subagent' || previous.agentId !== threadId) continue;
      const next = this.decorateSubagent(previous);
      if (JSON.stringify(previous) === JSON.stringify(next)) continue;
      this.pagedItems.set(id, next);
      for (const listener of this.listeners) listener.onReplace(next);
    }
  }

  /** Preserve an already-hydrated child card across parent-page reconciliation. */
  private decorateSubagent(item: ChatItem): ChatItem {
    if (item.kind !== 'subagent' || item.agentId === undefined) return item;
    const child = this.children.get(item.agentId);
    if (child === undefined || (!child.hydrated && child.items.length === 0)) return item;
    const items = child.earlierCursor === undefined ? child.items : [
      { kind: 'system' as const, id: `codex-child-truncated-${item.agentId}`, subtype: 'transcript-truncated',
        text: 'Earlier records in this Codex subagent conversation are not loaded.' },
      ...child.items,
    ];
    return {
      ...item,
      ...(child.name === undefined ? {} : { description: child.name }),
      ...(child.agentType === undefined ? {} : { agentType: child.agentType }),
      ...(child.model === undefined ? {} : { model: child.model }),
      ...(child.runtimeStatus === undefined ? {} : { status: child.runtimeStatus }),
      items,
      summary: summarizeChain(child.items, { startedAt: child.startedAt }),
    };
  }

  private publishDiff(next: ChatItem[]): void {
    const previousById = new Map(this.items.map((item) => [item.id, item]));
    for (const item of next) {
      const previous = previousById.get(item.id);
      if (previous === undefined) {
        for (const listener of this.listeners) listener.onAppend(item);
      } else if (JSON.stringify(previous) !== JSON.stringify(item)) {
        for (const listener of this.listeners) listener.onReplace(item);
      }
    }
  }
}
