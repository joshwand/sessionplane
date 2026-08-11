// WS JSON-RPC server. One HTTP server on loopback; /rpc upgrades to WebSocket
// with bearer-token auth. Requests dispatch to handlers; server->client events
// are JSON-RPC notifications carrying a per-connection seq.

import { createServer, type IncomingMessage, type Server } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import { basename, resolve, sep } from 'node:path';

import { transcriptPathFor } from '@vsagent/transcript';

import { WebSocket, WebSocketServer } from 'ws';

import type {
  EventMap,
  EventName,
  JsonRpcRequest,
  RpcMethod,
  RpcRequestMap,
} from '@vsagent/protocol';
import { RpcErrorCodes } from '@vsagent/protocol';

import type { Session, SessionStatus } from '@vsagent/protocol';

import { SessionService } from './sessions.js';
import { SessionFeed } from './feed.js';
import { listCommands } from './commands.js';
import { listFileHistoryVersions, readFileHistoryVersion } from './file-history.js';
import {
  createWorktree,
  gitRepoRoot,
  listWorktrees,
  mergeWorktree,
  removeWorktree,
  BranchNotMergedError,
  MergeConflictError,
  RepoDirtyError,
  WorktreeDirtyError,
  type WorktreeInfo,
} from './worktree.js';
import { Observer } from './observer.js';
import { ClaudeSdkRunner } from './runners/claude-sdk.js';
import type { Runner, RunnerStartOptions, RunnerStatus } from './runners/runner.js';
import type { DaemonEnv } from './env.js';

const DAEMON_VERSION = '0.0.1';

export interface DaemonServerInfo {
  port: number;
  token: string;
}

interface Connection {
  socket: WebSocket;
  seq: number;
  /** sessionId -> unsubscribe fn */
  subscriptions: Map<string, () => void>;
}

export interface RunnerFactory {
  (events: ConstructorParameters<typeof ClaudeSdkRunner>[0]): Runner;
}

export class DaemonServer {
  readonly sessions: SessionService;
  private readonly feeds = new Map<string, SessionFeed>();
  private readonly runners = new Map<string, Runner>();
  /** Sessions we started that have no transcript on disk yet. */
  private readonly created = new Map<string, Session>();
  private readonly connections = new Set<Connection>();
  /** Swappable for tests. */
  runnerFactory: RunnerFactory = (events) => new ClaudeSdkRunner(events);
  private http: Server | undefined;
  private wss: WebSocketServer | undefined;
  readonly token: string;

  readonly observer: Observer;

  constructor(readonly env: DaemonEnv, token?: string) {
    this.sessions = new SessionService(env);
    this.token = token ?? randomBytes(32).toString('hex');
    this.observer = new Observer(env, () => void this.onObserverChange());
  }

  private async onObserverChange(): Promise<void> {
    // Push fresh decorated sessions for everything the observer knows about.
    for (const state of this.observer.snapshot().values()) {
      const session = await this.decoratedSession(state.sessionId);
      if (session === undefined) continue;
      for (const connection of this.connections) {
        this.notify(connection, 'session.updated', { session });
      }
    }
  }

  /** Apply runner/external liveness on top of a cold session record. */
  private decorate(session: Session): Session {
    const runner = this.runners.get(session.sessionId);
    if (runner !== undefined) {
      return {
        ...session,
        status: mapRunnerStatus(runner.status),
        liveness: 'attached',
        origin: 'vsagent',
      };
    }
    const external = this.observer.lookup(session.sessionId);
    if (external !== undefined) {
      const decorated: Session = {
        ...session,
        status: external.status,
        liveness: 'observed',
        origin: 'external',
      };
      if (external.needs !== undefined) decorated.needs = external.needs;
      return decorated;
    }
    return session;
  }

  private async decoratedSession(sessionId: string): Promise<Session | undefined> {
    const session = await this.findSessionAnywhere(sessionId);
    return session === undefined ? undefined : this.decorate(session);
  }

  get clientCount(): number {
    return this.connections.size;
  }

  async listen(port = 0): Promise<DaemonServerInfo> {
    const http = createServer((req, res) => {
      if (req.url === '/healthz') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, version: DAEMON_VERSION }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    const wss = new WebSocketServer({ noServer: true });

    http.on('upgrade', (req, socket, head) => {
      if (!this.authorized(req)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
      if (pathname !== '/rpc') {
        socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => this.onConnection(ws));
    });

    await new Promise<void>((resolve, reject) => {
      http.once('error', reject);
      http.listen(port, '127.0.0.1', () => resolve());
    });
    this.http = http;
    this.wss = wss;
    await this.observer.start();
    const address = http.address();
    if (address === null || typeof address === 'string') {
      throw new Error('daemon: could not determine listen port');
    }
    return { port: address.port, token: this.token };
  }

  private authorized(req: IncomingMessage): boolean {
    const header = req.headers['authorization'];
    if (typeof header === 'string' && header === `Bearer ${this.token}`) return true;
    // Browsers cannot set WS headers; accept the token via query param too.
    const url = new URL(req.url ?? '/', 'http://localhost');
    return url.searchParams.get('token') === this.token;
  }

  private onConnection(socket: WebSocket): void {
    const connection: Connection = { socket, seq: 0, subscriptions: new Map() };
    this.connections.add(connection);
    socket.on('message', (data) => void this.onMessage(connection, data));
    socket.on('close', () => {
      for (const unsubscribe of connection.subscriptions.values()) unsubscribe();
      connection.subscriptions.clear();
      this.connections.delete(connection);
      this.reapFeeds();
    });
  }

  private notify<E extends EventName>(connection: Connection, method: E, params: EventMap[E]): void {
    if (connection.socket.readyState !== WebSocket.OPEN) return;
    connection.seq += 1;
    connection.socket.send(
      JSON.stringify({ jsonrpc: '2.0', method, params: { ...params, seq: connection.seq } }),
    );
  }

  private async onMessage(connection: Connection, data: unknown): Promise<void> {
    let request: JsonRpcRequest;
    try {
      request = JSON.parse(String(data)) as JsonRpcRequest;
    } catch {
      this.sendError(connection, null, RpcErrorCodes.ParseError, 'invalid JSON');
      return;
    }
    if (request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
      this.sendError(connection, request.id ?? null, RpcErrorCodes.InvalidRequest, 'not JSON-RPC 2.0');
      return;
    }
    try {
      const result = await this.dispatch(connection, request.method, request.params ?? {});
      connection.socket.send(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }));
    } catch (error) {
      const known = error instanceof RpcError ? error : undefined;
      this.sendError(
        connection,
        request.id,
        known?.code ?? RpcErrorCodes.InternalError,
        known?.message ?? String(error),
      );
    }
  }

  private sendError(
    connection: Connection,
    id: number | string | null,
    code: number,
    message: string,
  ): void {
    if (connection.socket.readyState !== WebSocket.OPEN) return;
    connection.socket.send(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }));
  }

  private async dispatch(
    connection: Connection,
    method: string,
    params: unknown,
  ): Promise<unknown> {
    switch (method as RpcMethod) {
      case 'daemon.status': {
        const authRequired = this.observer.authRequired || (await this.sessions.authRequired());
        const status: RpcRequestMap['daemon.status']['result'] = {
          version: DAEMON_VERSION,
          pid: process.pid,
        };
        if (authRequired) status.authRequired = true;
        return status;
      }
      case 'projects.list':
        return this.sessions.listProjects();
      case 'sessions.list': {
        const p = params as RpcRequestMap['sessions.list']['params'];
        const sessions = await this.sessions.listSessions(p.projectPath);
        const known = new Set(sessions.map((s) => s.sessionId));
        for (const session of this.created.values()) {
          if (known.has(session.sessionId)) continue;
          if (p.projectPath !== undefined && session.project.rootPath !== p.projectPath) continue;
          sessions.push(session);
        }
        return sessions.map((s) => this.decorate(s));
      }
      case 'sessions.subscribe': {
        const p = params as RpcRequestMap['sessions.subscribe']['params'];
        return this.subscribe(connection, p.sessionId);
      }
      case 'sessions.unsubscribe': {
        const p = params as RpcRequestMap['sessions.unsubscribe']['params'];
        connection.subscriptions.get(p.sessionId)?.();
        connection.subscriptions.delete(p.sessionId);
        this.reapFeeds();
        return { ok: true };
      }
      case 'sessions.resume': {
        const p = params as RpcRequestMap['sessions.resume']['params'];
        return this.resume(p.sessionId);
      }
      case 'sessions.create': {
        const p = params as RpcRequestMap['sessions.create']['params'];
        return this.create(p);
      }
      case 'sessions.send': {
        const p = params as RpcRequestMap['sessions.send']['params'];
        const runner = this.runners.get(p.sessionId);
        if (runner === undefined) {
          throw new RpcError(RpcErrorCodes.NotAttached, `session ${p.sessionId} has no runner; resume first`);
        }
        runner.send(p.text);
        return { ok: true };
      }
      case 'sessions.interrupt': {
        const p = params as RpcRequestMap['sessions.interrupt']['params'];
        const runner = this.runners.get(p.sessionId);
        if (runner === undefined) {
          throw new RpcError(RpcErrorCodes.NotAttached, `session ${p.sessionId} has no runner`);
        }
        await runner.interrupt();
        return { ok: true };
      }
      case 'sessions.setPermissionMode': {
        const p = params as RpcRequestMap['sessions.setPermissionMode']['params'];
        const runner = this.runners.get(p.sessionId);
        if (runner === undefined) {
          throw new RpcError(
            RpcErrorCodes.NotAttached,
            `session ${p.sessionId} has no runner; resume first`,
          );
        }
        await runner.setPermissionMode(p.mode);
        return { ok: true };
      }
      case 'permissions.respond': {
        const p = params as RpcRequestMap['permissions.respond']['params'];
        const runner = this.runners.get(p.sessionId);
        const decision: Parameters<Runner['respondPermission']>[1] = { behavior: p.behavior };
        if (p.updatedInput !== undefined) decision.updatedInput = p.updatedInput;
        if (p.message !== undefined) decision.message = p.message;
        if (runner === undefined || !runner.respondPermission(p.requestId, decision)) {
          throw new RpcError(
            RpcErrorCodes.NotAttached,
            `no pending permission ${p.requestId} on session ${p.sessionId}`,
          );
        }
        return { ok: true };
      }
      case 'fileHistory.versions': {
        const p = params as RpcRequestMap['fileHistory.versions']['params'];
        const versions = await listFileHistoryVersions(this.env.claudeDir, p.sessionId, p.filePath);
        return { versions };
      }
      case 'fileHistory.read': {
        const p = params as RpcRequestMap['fileHistory.read']['params'];
        const content = await readFileHistoryVersion(
          this.env.claudeDir,
          p.sessionId,
          p.filePath,
          p.version,
        );
        if (content === undefined) {
          throw new RpcError(
            RpcErrorCodes.SessionNotFound,
            `no file-history backup v${p.version} for ${p.filePath} in session ${p.sessionId}`,
          );
        }
        return { content };
      }
      case 'worktrees.list': {
        const p = params as RpcRequestMap['worktrees.list']['params'];
        return this.listWorktrees(p.repoPath);
      }
      case 'worktrees.remove': {
        const p = params as RpcRequestMap['worktrees.remove']['params'];
        const repoRoot = await this.requireRepoRoot(p.repoPath);
        const removeOptions: { force?: boolean; deleteBranch?: boolean } = {};
        if (p.force !== undefined) removeOptions.force = p.force;
        if (p.deleteBranch !== undefined) removeOptions.deleteBranch = p.deleteBranch;
        await this.stopRunnersUnder(p.worktreePath);
        try {
          await removeWorktree(repoRoot, p.worktreePath, removeOptions);
        } catch (error) {
          if (error instanceof WorktreeDirtyError) {
            throw new RpcError(RpcErrorCodes.WorktreeDirty, error.message);
          }
          if (error instanceof BranchNotMergedError) {
            throw new RpcError(RpcErrorCodes.BranchNotMerged, error.message);
          }
          throw error;
        }
        return { removed: true };
      }
      case 'worktrees.merge': {
        const p = params as RpcRequestMap['worktrees.merge']['params'];
        const repoRoot = await this.requireRepoRoot(p.repoPath);
        try {
          const commit = await mergeWorktree(repoRoot, p.branch);
          return { merged: true, commit };
        } catch (error) {
          if (error instanceof RepoDirtyError) {
            throw new RpcError(RpcErrorCodes.RepoDirty, error.message);
          }
          if (error instanceof MergeConflictError) {
            throw new RpcError(RpcErrorCodes.MergeConflict, error.message);
          }
          throw error;
        }
      }
      case 'commands.list': {
        const p = params as RpcRequestMap['commands.list']['params'];
        return listCommands(this.env.claudeDir, p.projectPath);
      }
      default:
        throw new RpcError(RpcErrorCodes.MethodNotFound, `unknown method ${method}`);
    }
  }

  private async subscribe(
    connection: Connection,
    sessionId: string,
  ): Promise<RpcRequestMap['sessions.subscribe']['result']> {
    const session = await this.decoratedSession(sessionId);
    if (session === undefined) {
      throw new RpcError(RpcErrorCodes.SessionNotFound, `session ${sessionId} not found`);
    }

    let feed = this.feeds.get(sessionId);
    if (feed === undefined) {
      feed = new SessionFeed(session.transcriptPath);
      this.feeds.set(sessionId, feed);
    }
    const items = await feed.start();

    connection.subscriptions.get(sessionId)?.();
    const unsubscribe = feed.subscribe({
      onAppend: (item) =>
        this.notify(connection, 'chat.append', { sessionId, item, cursor: String(Date.now()) }),
      onReplace: (item) =>
        this.notify(connection, 'chat.replace', { sessionId, item, cursor: String(Date.now()) }),
    });
    connection.subscriptions.set(sessionId, unsubscribe);

    return { items, cursor: String(Date.now()), session };
  }

  private async resume(sessionId: string): Promise<{ ok: true }> {
    if (this.runners.has(sessionId)) return { ok: true };
    const session = await this.findSessionAnywhere(sessionId);
    if (session === undefined) {
      throw new RpcError(RpcErrorCodes.SessionNotFound, `session ${sessionId} not found`);
    }
    // One live driver per session: refuse while an external process owns it.
    const external = this.observer.lookup(sessionId);
    if (external?.source === 'process' && external.status === 'running') {
      throw new RpcError(
        RpcErrorCodes.SessionBusyElsewhere,
        `session ${sessionId} is busy in another process (pid ${external.pid ?? '?'})`,
      );
    }
    if (session.project.rootPath === '(unknown)') {
      throw new RpcError(RpcErrorCodes.InternalError, `session ${sessionId} has no known cwd`);
    }

    await this.attach(sessionId, { sessionId, cwd: session.project.rootPath });
    await this.broadcastSessionStatus(sessionId, 'idle');
    return { ok: true };
  }

  private async create(
    params: RpcRequestMap['sessions.create']['params'],
  ): Promise<RpcRequestMap['sessions.create']['result']> {
    let cwdIsDir = false;
    try {
      cwdIsDir = statSync(params.cwd).isDirectory();
    } catch {
      // fall through to the error below
    }
    if (!cwdIsDir) {
      throw new RpcError(RpcErrorCodes.InternalError, `cwd is not a directory: ${params.cwd}`);
    }
    let cwd = params.cwd;
    let worktree: WorktreeInfo | undefined;
    if (params.worktree === true) {
      try {
        worktree = await createWorktree(params.cwd);
      } catch (error) {
        throw new RpcError(RpcErrorCodes.InternalError, `worktree creation failed: ${String(error)}`);
      }
      cwd = worktree.path;
    }
    const sessionId = randomUUID();
    const session: Session = {
      sessionId,
      project: { rootPath: cwd, name: basename(cwd) },
      title: 'New session',
      status: 'idle',
      liveness: 'attached',
      origin: 'vsagent',
      lastActivityAt: new Date().toISOString(),
      transcriptPath: transcriptPathFor(this.env.claudeDir, cwd, sessionId),
    };
    // repoRootPath only for worktree sessions: cold sessions derive it solely
    // from the worktree path marker, so setting it for plain-repo creates
    // would group them differently before and after the transcript appears.
    if (worktree !== undefined) {
      session.worktreePath = worktree.path;
      session.gitBranch = worktree.branch;
      session.repoRootPath = worktree.repoRoot;
    }
    if (params.model !== undefined) session.model = params.model;
    this.created.set(sessionId, session);

    const start: RunnerStartOptions = { sessionId, cwd, fresh: true };
    if (params.model !== undefined) start.model = params.model;
    if (params.permissionMode !== undefined) start.permissionMode = params.permissionMode;
    try {
      await this.attach(sessionId, start);
    } catch (error) {
      this.created.delete(sessionId);
      throw error;
    }
    for (const connection of this.connections) {
      this.notify(connection, 'session.updated', { session });
    }
    return { session };
  }

  /** Resolve the repo root for an RPC repoPath, or fail with an RpcError. */
  private async requireRepoRoot(repoPath: string): Promise<string> {
    const repoRoot = await gitRepoRoot(repoPath);
    if (repoRoot === undefined) {
      throw new RpcError(RpcErrorCodes.InternalError, `not a git repository: ${repoPath}`);
    }
    return repoRoot;
  }

  private async listWorktrees(
    repoPath: string,
  ): Promise<RpcRequestMap['worktrees.list']['result']> {
    const repoRoot = await this.requireRepoRoot(repoPath);
    const entries = await listWorktrees(repoRoot);
    // Known sessions (stored + freshly created) whose cwd lies inside a worktree.
    const sessions = await this.sessions.listSessions();
    for (const session of this.created.values()) {
      if (!sessions.some((s) => s.sessionId === session.sessionId)) sessions.push(session);
    }
    const worktrees = entries.map((entry) => ({
      ...entry,
      sessionIds: sessions
        .filter(
          (s) =>
            s.project.rootPath === entry.path || s.project.rootPath.startsWith(entry.path + sep),
        )
        .map((s) => s.sessionId),
    }));
    return { worktrees };
  }

  /**
   * Stop and detach every live runner whose session cwd lies inside
   * worktreePath, so worktree removal never pulls the directory out from
   * under a running session. Exited runners broadcast their final status
   * through the usual onStatus path.
   */
  private async stopRunnersUnder(worktreePath: string): Promise<void> {
    const target = resolve(worktreePath);
    for (const [sessionId, runner] of [...this.runners]) {
      const session = await this.findSessionAnywhere(sessionId);
      if (session === undefined) continue;
      const cwd = resolve(session.project.rootPath);
      if (cwd !== target && !cwd.startsWith(target + sep)) continue;
      await runner.stop().catch(() => undefined);
      // stop() normally emits 'exited', which already detaches the runner;
      // delete defensively for runners that exit without the event.
      this.runners.delete(sessionId);
    }
  }

  /** The store knows sessions with transcripts; `created` covers new ones before their first send. */
  private async findSessionAnywhere(sessionId: string): Promise<Session | undefined> {
    const stored = await this.sessions.findSession(sessionId);
    if (stored !== undefined) {
      // The transcript materialized; the placeholder record is obsolete.
      this.created.delete(sessionId);
      return stored;
    }
    return this.created.get(sessionId);
  }

  private async attach(sessionId: string, start: RunnerStartOptions): Promise<void> {
    const runner = this.runnerFactory({
      onStatus: (status) => {
        if (status === 'exited') this.runners.delete(sessionId);
        void this.broadcastSessionStatus(sessionId, mapRunnerStatus(status));
        // A finished turn changes title/context; refresh list caches lazily.
        this.sessions.invalidate();
      },
      onDelta: (channel, textDelta) => this.bufferDelta(sessionId, channel, textDelta),
      onPermissionRequest: (request) => {
        for (const connection of this.connections) {
          this.notify(connection, 'permission.request', {
            request: {
              sessionId,
              requestId: request.requestId,
              toolName: request.toolName,
              input: request.input,
            },
          });
        }
      },
      onPermissionResolved: (requestId) => {
        for (const connection of this.connections) {
          this.notify(connection, 'permission.resolved', { sessionId, requestId });
        }
      },
    });

    this.runners.set(sessionId, runner);
    try {
      await runner.start(start);
    } catch (error) {
      this.runners.delete(sessionId);
      throw new RpcError(RpcErrorCodes.InternalError, `runner start failed: ${String(error)}`);
    }
  }

  private readonly deltaBuffers = new Map<string, { text: string; thinking: string }>();
  private deltaFlushTimer: ReturnType<typeof setTimeout> | undefined;

  /** Coalesce streaming deltas on a short timer so bursts don't flood the WS. */
  private bufferDelta(sessionId: string, channel: 'text' | 'thinking', textDelta: string): void {
    let buffer = this.deltaBuffers.get(sessionId);
    if (buffer === undefined) {
      buffer = { text: '', thinking: '' };
      this.deltaBuffers.set(sessionId, buffer);
    }
    buffer[channel] += textDelta;
    this.deltaFlushTimer ??= setTimeout(() => {
      this.deltaFlushTimer = undefined;
      for (const [id, pending] of this.deltaBuffers) {
        this.deltaBuffers.delete(id);
        for (const channelKey of ['text', 'thinking'] as const) {
          const chunk = pending[channelKey];
          if (chunk.length === 0) continue;
          for (const connection of this.connections) {
            if (!connection.subscriptions.has(id)) continue;
            this.notify(connection, 'chat.delta', {
              sessionId: id,
              itemId: `live:${id}`,
              channel: channelKey,
              textDelta: chunk,
              cursor: String(Date.now()),
            });
          }
        }
      }
    }, 40);
  }

  private async broadcastSessionStatus(sessionId: string, status: SessionStatus): Promise<void> {
    const base = await this.sessions.findSession(sessionId);
    if (base === undefined) return;
    const attached = this.runners.has(sessionId);
    const session: Session = {
      ...base,
      status,
      liveness: attached ? 'attached' : base.liveness,
      origin: attached ? 'vsagent' : base.origin ?? 'external',
    };
    for (const connection of this.connections) {
      this.notify(connection, 'session.updated', { session });
    }
  }

  /** Expose runner-attachment so listSessions can mark attached sessions. */
  runnerStatusFor(sessionId: string): RunnerStatus | undefined {
    return this.runners.get(sessionId)?.status;
  }

  private reapFeeds(): void {
    for (const [sessionId, feed] of this.feeds) {
      if (feed.listenerCount === 0) {
        feed.dispose();
        this.feeds.delete(sessionId);
      }
    }
  }

  async close(): Promise<void> {
    if (this.deltaFlushTimer !== undefined) clearTimeout(this.deltaFlushTimer);
    this.observer.dispose();
    for (const runner of this.runners.values()) {
      await runner.stop().catch(() => undefined);
    }
    this.runners.clear();
    for (const feed of this.feeds.values()) feed.dispose();
    this.feeds.clear();
    for (const connection of this.connections) connection.socket.close();
    this.wss?.close();
    await new Promise<void>((resolve) => {
      if (this.http === undefined) return resolve();
      this.http.close(() => resolve());
    });
  }
}

function mapRunnerStatus(status: RunnerStatus): SessionStatus {
  switch (status) {
    case 'starting':
    case 'running':
      return 'running';
    case 'needs-input':
      return 'needs-input';
    case 'idle':
      return 'idle';
    case 'error':
      return 'error';
    case 'exited':
      return 'done';
  }
}

export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}
