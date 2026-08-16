import type { ChatItem } from '@vsagent/protocol';

import { codexThreadToChatItems } from './codex-items.js';
import {
  CodexAppServerTransport,
  type CodexNotification,
} from './runners/codex-app-server.js';

export interface CodexFeedEvents {
  onAppend(item: ChatItem): void;
  onReplace(item: ChatItem): void;
}

export interface CodexFeedOptions {
  codexHome?: string;
  transportFactory?: (onNotification: (notification: CodexNotification) => void) => CodexAppServerTransport;
}

function object(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
}

function isUnpersistedThreadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /(?:thread not loaded|no rollout found for thread id)/i.test(message);
}

/** Provider-neutral history feed backed by thread/read snapshots. */
export class CodexFeed {
  private readonly listeners = new Set<CodexFeedEvents>();
  private readonly transportFactory: NonNullable<CodexFeedOptions['transportFactory']>;
  private transport: CodexAppServerTransport | undefined;
  private items: ChatItem[] = [];
  private refreshPromise: Promise<void> | undefined;
  private refreshQueued = false;
  private disposed = false;

  constructor(readonly sessionId: string, options: CodexFeedOptions = {}) {
    this.transportFactory = options.transportFactory ?? ((onNotification) => new CodexAppServerTransport({
      onNotification,
      ...(options.codexHome === undefined ? {} : { env: { CODEX_HOME: options.codexHome } }),
    }));
  }

  get listenerCount(): number {
    return this.listeners.size;
  }

  /** Codex history is API-backed and currently has no backward page cursor. */
  get snapshotStartOffset(): undefined {
    return undefined;
  }

  async start(): Promise<ChatItem[]> {
    if (this.transport !== undefined) return this.items;
    this.disposed = false;
    const transport = this.transportFactory((notification) => this.onNotification(notification));
    this.transport = transport;
    try {
      await transport.connect();
      this.items = await this.readItems(transport);
      return this.items;
    } catch (error) {
      transport.close();
      this.transport = undefined;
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
        const next = await this.readItems(transport);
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
    this.transport?.close();
    this.transport = undefined;
    this.listeners.clear();
    this.items = [];
  }

  private async readItems(transport: CodexAppServerTransport): Promise<ChatItem[]> {
    try {
      const result = object(await transport.request('thread/read', {
        threadId: this.sessionId,
        includeTurns: true,
      }));
      return codexThreadToChatItems(result['thread']);
    } catch (error) {
      // A fresh thread lives only in its runner's app-server process until the
      // first turn creates a rollout. A separate history connection cannot read
      // it yet, but should stay connected so the post-turn refresh can succeed.
      if (this.items.length === 0 && isUnpersistedThreadError(error)) return [];
      throw error;
    }
  }

  private onNotification(notification: CodexNotification): void {
    if (!notification.method.startsWith('thread/') &&
        !notification.method.startsWith('turn/') &&
        !notification.method.startsWith('item/')) return;
    const params = object(notification.params);
    const notifiedThreadId = typeof params['threadId'] === 'string' ? params['threadId'] : undefined;
    if (notifiedThreadId !== undefined && notifiedThreadId !== this.sessionId) return;
    void this.refresh().catch((error) => {
      if (process.env['VSAGENT_DEBUG_RUNNER'] === '1') console.error(`[codex-feed] ${String(error)}`);
    });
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
