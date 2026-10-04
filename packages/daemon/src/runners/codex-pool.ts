import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SOCKET_DIR_PREFIX } from './codex-orphans.js';
import { CodexAppServerTransport, type CodexAppServerOptions, type CodexNotification, type CodexServerRequest, type JsonRpcId } from './codex-app-server.js';

const SOCKET_FILE_NAME = 'app-server.sock';

type Listener = Pick<CodexAppServerOptions, 'onNotification' | 'onRequest' | 'onStderr' | 'onExit'>;
interface Entry { transport: CodexAppServerTransport; listeners: Set<Listener>; owners: Map<string, Listener>; failed: boolean; socketDir?: string | undefined; reconnect(): void; }

/** Daemon-owned connections. Credential/config overlays are isolated; leases never kill another session. */
export class CodexConnectionPool {
  private closed = false;
  private readonly observers = new Set<(notification: CodexNotification) => void>();
  subscribe(listener: (notification: CodexNotification) => void): () => void {
    this.observers.add(listener);
    return () => this.observers.delete(listener);
  }
  private readonly entries = new Map<string, Entry>();
  private readonly socketDirs = new Set<string>();
  constructor(private readonly defaults: CodexAppServerOptions = {}, private readonly factory = (options: CodexAppServerOptions) => new CodexAppServerTransport(options)) {}

  /** A fresh private socket path (0700 directory) for one app-server launch. */
  private allocateSocketDir(): string {
    const dir = mkdtempSync(join(tmpdir(), SOCKET_DIR_PREFIX));
    this.socketDirs.add(dir);
    return dir;
  }

  private removeSocketDir(dir: string | undefined): void {
    if (dir === undefined) return;
    this.socketDirs.delete(dir);
    rmSync(dir, { recursive: true, force: true });
  }

  lease(options: CodexAppServerOptions = {}): CodexAppServerTransport {
    if (this.closed) throw new Error('Codex connection pool is closed');
    const env = { ...this.defaults.env, ...options.env };
    const key = JSON.stringify([options.executable ?? this.defaults.executable, Object.entries(env).sort(([a], [b]) => a.localeCompare(b)), options.configOverrides ?? []]);
    let entry = this.entries.get(key);
    if (entry === undefined) {
      const listeners = new Set<Listener>();
      const owners = new Map<string, Listener>();
      const created: Entry = {transport: undefined as unknown as CodexAppServerTransport, listeners, owners, failed: true, reconnect: () => {
        if (this.closed) throw new Error('Codex connection pool is closed');
        if (!created.failed) return;
        this.removeSocketDir(created.socketDir);
        created.socketDir = undefined;
        created.transport = createTransport();
        created.failed = false;
      }};
      const createTransport = (): CodexAppServerTransport => {
        const launch = { ...this.defaults, ...options };
        const socketDir = launch.spawnProcess === undefined && launch.socketPath === undefined ? this.allocateSocketDir() : undefined;
        created.socketDir = socketDir;
        const transport = this.factory({ ...launch, env,
          ...(socketDir === undefined ? {} : { socketPath: join(socketDir, SOCKET_FILE_NAME) }),
          onNotification: (notification: CodexNotification) => {
            if (created.failed || created.transport !== transport) return;
            for (const observer of this.observers) observer(notification);
            for (const listener of listeners) listener.onNotification?.(notification);
            // Read-only feeds on the default connection also follow profile-owned threads.
            for (const other of this.entries.values()) {
              if (other.listeners === listeners) continue;
              for (const listener of other.listeners) if (listener.onRequest === undefined) listener.onNotification?.(notification);
            }
          },
          onRequest: (request: CodexServerRequest) => {
            if (created.failed || created.transport !== transport) return;
            const params = request.params as { threadId?: string } | undefined;
            const owner = params?.threadId === undefined ? [...listeners].find((listener) => listener.onRequest !== undefined) : owners.get(params.threadId);
            if (owner?.onRequest !== undefined) owner.onRequest(request);
            else transport.respondError(request.id, -32000, 'No active session can handle this request');
          },
          onStderr: (text) => {
            if (created.failed || created.transport !== transport) return;
            for (const listener of listeners) listener.onStderr?.(text);
          },
          onExit: (error) => {
            if (created.failed || created.transport !== transport) return;
            created.failed = true;
            this.removeSocketDir(socketDir);
            if (created.socketDir === socketDir) created.socketDir = undefined;
            owners.clear();
            // Read feeds survive replacement. Failed runners must be explicitly resumed.
            for (const listener of [...listeners]) {
              if (listener.onRequest !== undefined) listeners.delete(listener);
              listener.onExit?.(error);
            }
          },
        });
        return transport;
      };
      entry = created;
      entry.reconnect();
      this.entries.set(key, entry);
    }
    return new CodexLease(entry, options);
  }

  close(): void {
    this.closed = true;
    for (const entry of this.entries.values()) entry.transport.close();
    this.entries.clear();
    this.observers.clear();
    for (const dir of [...this.socketDirs]) this.removeSocketDir(dir);
  }
}

class CodexLease extends CodexAppServerTransport {
  constructor(private readonly entry: Entry, private readonly listener: Listener) { super(); }
  override async connect(): Promise<void> {
    this.entry.listeners.add(this.listener);
    try {
      this.entry.reconnect();
      await this.entry.transport.connect();
      this.versionWarning = this.entry.transport.versionWarning;
    } catch (error) { this.entry.listeners.delete(this.listener); throw error; }
  }
  override async request(method: string, params?: unknown): Promise<unknown> {
    if (this.listener.onRequest !== undefined && !this.entry.listeners.has(this.listener)) throw new Error('Codex runner lease is no longer active');
    this.entry.reconnect();
    await this.entry.transport.connect();
    const threadId = (params as { threadId?: string } | undefined)?.threadId;
    if (threadId !== undefined && this.listener.onRequest !== undefined) this.entry.owners.set(threadId, this.listener);
    const result = await this.entry.transport.request(method, params);
    if (method === 'thread/start' || method === 'thread/resume') {
      const id = (result as { thread?: { id?: string } }).thread?.id;
      if (id !== undefined && this.listener.onRequest !== undefined) this.entry.owners.set(id, this.listener);
    }
    return result;
  }
  override notify(method: string, params?: unknown): void {
    if (this.entry.listeners.has(this.listener)) this.entry.transport.notify(method, params);
  }
  override respond(id: JsonRpcId, result: unknown): void {
    if (this.entry.listeners.has(this.listener)) this.entry.transport.respond(id, result);
  }
  override respondError(id: JsonRpcId, code: number, message: string): void {
    if (this.entry.listeners.has(this.listener)) this.entry.transport.respondError(id, code, message);
  }
  override close(): void {
    this.entry.listeners.delete(this.listener);
    for (const [id, owner] of this.entry.owners) if (owner === this.listener) this.entry.owners.delete(id);
  }
}
