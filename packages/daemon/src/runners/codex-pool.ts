import { CodexAppServerTransport, type CodexAppServerOptions, type CodexNotification, type CodexServerRequest, type JsonRpcId } from './codex-app-server.js';

type Listener = Pick<CodexAppServerOptions, 'onNotification' | 'onRequest' | 'onStderr' | 'onExit'>;
interface Entry { transport: CodexAppServerTransport; listeners: Set<Listener>; owners: Map<string, Listener>; }

/** Daemon-owned connections. Credential/config overlays are isolated; leases never kill another session. */
export class CodexConnectionPool {
  private readonly observers = new Set<(notification: CodexNotification) => void>();
  subscribe(listener: (notification: CodexNotification) => void): () => void {
    this.observers.add(listener);
    return () => this.observers.delete(listener);
  }
  private readonly entries = new Map<string, Entry>();
  constructor(private readonly defaults: CodexAppServerOptions = {}, private readonly factory = (options: CodexAppServerOptions) => new CodexAppServerTransport(options)) {}

  lease(options: CodexAppServerOptions = {}): CodexAppServerTransport {
    const env = { ...this.defaults.env, ...options.env };
    const key = JSON.stringify([options.executable ?? this.defaults.executable, Object.entries(env).sort(([a], [b]) => a.localeCompare(b)), options.configOverrides ?? []]);
    let entry = this.entries.get(key);
    if (entry === undefined) {
      const listeners = new Set<Listener>();
      const owners = new Map<string, Listener>();
      const transport = this.factory({ ...this.defaults, ...options, env,
        onNotification: (notification: CodexNotification) => {
          for (const observer of this.observers) observer(notification);
          for (const listener of listeners) listener.onNotification?.(notification);
          // Read-only feeds on the default connection also follow profile-owned threads.
          for (const other of this.entries.values()) {
            if (other.listeners === listeners) continue;
            for (const listener of other.listeners) if (listener.onRequest === undefined) listener.onNotification?.(notification);
          }
        },
        onRequest: (request: CodexServerRequest) => {
          const params = request.params as { threadId?: string } | undefined;
          const owner = params?.threadId === undefined ? [...listeners].find((listener) => listener.onRequest !== undefined) : owners.get(params.threadId);
          if (owner?.onRequest !== undefined) owner.onRequest(request);
          else transport.respondError(request.id, -32000, 'No active session can handle this request');
        },
        onStderr: (text) => { for (const listener of listeners) listener.onStderr?.(text); },
        onExit: (error) => {
          this.entries.delete(key);
          for (const listener of listeners) listener.onExit?.(error);
        },
      });
      entry = { transport, listeners, owners };
      this.entries.set(key, entry);
    }
    return new CodexLease(entry, options);
  }

  close(): void {
    for (const entry of this.entries.values()) entry.transport.close();
    this.entries.clear();
    this.observers.clear();
  }
}

class CodexLease extends CodexAppServerTransport {
  constructor(private readonly entry: Entry, private readonly listener: Listener) { super(); }
  override async connect(): Promise<void> {
    this.entry.listeners.add(this.listener);
    try {
      await this.entry.transport.connect();
      this.versionWarning = this.entry.transport.versionWarning;
    } catch (error) { this.entry.listeners.delete(this.listener); throw error; }
  }
  override async request(method: string, params?: unknown): Promise<unknown> {
    const threadId = (params as { threadId?: string } | undefined)?.threadId;
    if (threadId !== undefined && this.listener.onRequest !== undefined) this.entry.owners.set(threadId, this.listener);
    const result = await this.entry.transport.request(method, params);
    if (method === 'thread/start' || method === 'thread/resume') {
      const id = (result as { thread?: { id?: string } }).thread?.id;
      if (id !== undefined && this.listener.onRequest !== undefined) this.entry.owners.set(id, this.listener);
    }
    return result;
  }
  override notify(method: string, params?: unknown): void { this.entry.transport.notify(method, params); }
  override respond(id: JsonRpcId, result: unknown): void { this.entry.transport.respond(id, result); }
  override respondError(id: JsonRpcId, code: number, message: string): void { this.entry.transport.respondError(id, code, message); }
  override close(): void {
    this.entry.listeners.delete(this.listener);
    for (const [id, owner] of this.entry.owners) if (owner === this.listener) this.entry.owners.delete(id);
  }
}
