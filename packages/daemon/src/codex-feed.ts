import type { ChatItem } from '@vsagent/protocol';

import { loadCodexPage } from './codex-history.js';
import { codexItemToChatItem, codexThreadToChatItems } from './codex-items.js';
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
    return loadCodexPage((method, params) => this.transport!.request(method, params), this.sessionId, cursor, limit);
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
      if (revision === this.revision) this.items = initial;
      else {
        const live = new Map(this.items.map(item => [item.id, item]));
        this.items = [...initial.map(item => live.get(item.id) ?? item),
          ...this.items.filter(item => !initial.some(snapshot => snapshot.id === item.id))];
      }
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
        this.publishDiff(next);
        this.items = next;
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
    if (notifiedThreadId !== undefined && notifiedThreadId !== this.sessionId) return;
    const method = notification.method;
    const raw = object(params['item']);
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
      if (process.env['VSAGENT_DEBUG_RUNNER'] === '1') console.error(`[codex-feed] ${String(error)}`);
    });
  }

  private upsert(raw: Record<string, unknown>): void {
    const id = raw['id'] as string;
    this.rawItems.set(id, raw);
    this.revision++;
    const previous = this.items.find((item) => item.id === id);
    const next = codexItemToChatItem(raw, id, previous?.timestamp);
    if (previous === undefined) this.items.push(next);
    else this.items[this.items.indexOf(previous)] = next;
    if (JSON.stringify(previous) === JSON.stringify(next)) return;
    for (const listener of this.listeners) {
      if (previous === undefined) listener.onAppend(next);
      else listener.onReplace(next);
    }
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
