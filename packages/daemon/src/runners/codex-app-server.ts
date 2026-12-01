import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

import WebSocket from 'ws';

import { findExecutable, resolveCodexExecutable } from './codex-executable.js';
import type { InitializeParams } from '../generated/codex/InitializeParams.js';
import type { InitializeResponse } from '../generated/codex/InitializeResponse.js';
import { CODEX_PROTOCOL_VERSION } from '../generated/codex/version.js';
import { assertSocketPathLength, connectCodexSocket, launchCodexServer, type LaunchedCodexServer } from './codex-socket.js';

export class CodexRpcError extends Error {
  constructor(readonly code: number, message: string, readonly data?: unknown) {
    super(`Codex RPC ${code}: ${message}`);
  }
}

export type JsonRpcId = string | number;

export interface CodexServerRequest {
  id: JsonRpcId;
  method: string;
  params?: unknown;
}

export interface CodexNotification {
  method: string;
  params?: unknown;
}

export interface CodexProcess {
  stdin: NodeJS.WritableStream;
  stdout: NodeJS.ReadableStream;
  stderr: NodeJS.ReadableStream;
  pid?: number | undefined;
  once(event: 'error', listener: (error: Error) => void): this;
  once(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): this;
  kill(signal?: NodeJS.Signals): boolean;
}

export interface CodexAppServerOptions {
  executable?: string;
  /** Environment overrides for the child (for example a non-default CODEX_HOME). */
  env?: NodeJS.ProcessEnv;
  /**
   * `key=value` config overrides passed as `-c` flags after the app-server
   * subcommand (both placements are accepted; this one is verified against
   * codex 0.147.0). How a provider profile's model_providers table and
   * model_provider selection reach the child.
   */
  configOverrides?: readonly string[];
  spawnProcess?: () => CodexProcess;
  /**
   * Unix socket path. When set, the transport launches `codex app-server --listen
   * unix://<path>` and talks to it over a WebSocket on that socket instead of
   * owning a stdio child. `spawnProcess` still overrides the launch.
   */
  socketPath?: string;
  /** Overall budget for a launched server to accept its first connection. */
  connectTimeoutMs?: number;
  onNotification?: (notification: CodexNotification) => void;
  onRequest?: (request: CodexServerRequest) => void;
  onStderr?: (text: string) => void;
  onExit?: (error: Error) => void;
}

interface PendingRequest {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

/** Surfaced whenever a Codex operation is attempted without the CLI installed. */
export const CODEX_NOT_INSTALLED_MESSAGE =
  'The Codex CLI was not found on PATH. Install Codex, or set SESSIONPLANE_CODEX_EXECUTABLE to its path.';

/**
 * Argument vector for the app-server child. Config overrides become `-c`
 * flags after the subcommand, the placement verified against codex 0.147.0.
 */
export function appServerArgs(configOverrides?: readonly string[]): string[] {
  return ['app-server', ...(configOverrides ?? []).flatMap((entry) => ['-c', entry])];
}

/** Minimal JSON-RPC-over-JSONL client for `codex app-server`. */
export class CodexAppServerTransport {
  private process: CodexProcess | undefined;
  private socket: WebSocket | undefined;
  private server: LaunchedCodexServer | undefined;
  private nextId = 1;
  private stdoutBuffer = '';
  private readonly pending = new Map<JsonRpcId, PendingRequest>();
  private failed = false;
  private connecting: Promise<void> | undefined;
  versionWarning: string | undefined;

  constructor(private readonly options: CodexAppServerOptions = {}) {}

  connect(): Promise<void> {
    return this.connecting ??= this.initialize().catch((error) => {
      this.close();
      this.connecting = undefined;
      throw error;
    });
  }

  private async initialize(): Promise<void> {
    if (this.process !== undefined) return;
    this.failed = false;
    this.stdoutBuffer = '';
    const executable = this.options.executable ?? resolveCodexExecutable();
    if (this.options.spawnProcess === undefined && findExecutable(executable) === undefined) {
      throw new Error(CODEX_NOT_INSTALLED_MESSAGE);
    }
    if (this.options.socketPath !== undefined) {
      await this.openSocket(this.options.socketPath, executable);
    } else {
      this.openStdio(executable);
    }

    const result = await this.request('initialize', {
      clientInfo: { name: 'sessionplane', title: 'SessionPlane', version: '0.0.1' },
      capabilities: { experimentalApi: true, requestAttestation: false },
    } satisfies InitializeParams) as InitializeResponse;
    const version = result.userAgent?.match(/(?:codex[^/ ]*[ /])?(\d+\.\d+\.\d+)/)?.[1];
    if (version !== undefined && version !== CODEX_PROTOCOL_VERSION) {
      this.versionWarning = `Codex ${version} differs from tested protocol ${CODEX_PROTOCOL_VERSION}. Some features may be unavailable.`;
      this.options.onStderr?.(this.versionWarning);
    }
    this.notify('initialized', {});
  }

  private openStdio(executable: string): void {
    const child = this.options.spawnProcess?.() ??
      (spawn(executable, appServerArgs(this.options.configOverrides), {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, ...this.options.env },
      }) as ChildProcessWithoutNullStreams);
    this.process = child;
    child.stdin.on('error', (error) => this.fail(error, true));
    child.stdout.setEncoding?.('utf8');
    child.stderr.setEncoding?.('utf8');
    child.stdout.on('data', (chunk) => this.consume(String(chunk)));
    child.stderr.on('data', (chunk) => this.options.onStderr?.(String(chunk)));
    child.once('error', (error) => this.fail(error, true));
    child.once('exit', (code, signal) => {
      this.fail(new Error(`codex app-server exited (${signal ?? code ?? 'unknown'})`), true);
    });
  }

  private async openSocket(socketPath: string, executable: string): Promise<void> {
    assertSocketPathLength(socketPath);
    const server = launchCodexServer({
      executable, socketPath, env: this.options.env, configOverrides: this.options.configOverrides,
      spawnProcess: this.options.spawnProcess,
      onStderr: (text) => this.options.onStderr?.(text),
      onExit: (error) => this.fail(error, true),
    });
    this.server = server;
    try {
      const socket = await connectCodexSocket(socketPath, server.exited, this.options.connectTimeoutMs);
      this.socket = socket;
      socket.on('message', (data) => this.handleLine(String(data)));
      socket.on('error', (error) => this.fail(error, true));
      socket.on('close', () => this.fail(new Error('codex app-server connection closed'), true));
    } catch (error) {
      server.kill();
      this.server = undefined;
      throw error;
    }
  }

  request(method: string, params?: unknown): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        this.write({ id, method, ...(params === undefined ? {} : { params }) });
      } catch (error) {
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  notify(method: string, params?: unknown): void {
    this.write({ method, ...(params === undefined ? {} : { params }) });
  }

  respond(id: JsonRpcId, result: unknown): void {
    this.write({ id, result });
  }

  respondError(id: JsonRpcId, code: number, message: string): void {
    this.write({ id, error: { code, message } });
  }

  close(): void {
    const child = this.process;
    const socket = this.socket;
    const server = this.server;
    this.process = undefined;
    this.socket = undefined;
    this.server = undefined;
    // The ensuing exit is intentional and must not be surfaced as a crash.
    this.failed = true;
    child?.kill('SIGTERM');
    socket?.close();
    server?.kill();
    this.fail(new Error('codex app-server closed'), false);
  }

  private write(message: object): void {
    const line = JSON.stringify(message);
    if (this.socket !== undefined) {
      if (this.socket.readyState !== WebSocket.OPEN) throw new Error('codex app-server connection is not open');
      this.socket.send(line);
      return;
    }
    if (this.process === undefined) throw new Error('codex app-server is not connected');
    this.process.stdin.write(`${line}\n`);
  }

  private consume(chunk: string): void {
    this.stdoutBuffer += chunk;
    for (;;) {
      const newline = this.stdoutBuffer.indexOf('\n');
      if (newline < 0) return;
      const line = this.stdoutBuffer.slice(0, newline).trim();
      this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1);
      this.handleLine(line);
    }
  }

  private handleLine(line: string): void {
    if (line.length === 0) return;
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(line) as Record<string, unknown>;
    } catch {
      this.options.onStderr?.(`invalid app-server JSON: ${line}`);
      return;
    }
    if (typeof message !== 'object' || message === null || Array.isArray(message)) return;
    const id = message['id'];
    if ((typeof id === 'number' || typeof id === 'string') && 'method' in message) {
      this.options.onRequest?.({
        id,
        method: String(message['method']),
        ...('params' in message ? { params: message['params'] } : {}),
      });
    } else if ((typeof id === 'number' || typeof id === 'string') && ('result' in message || 'error' in message)) {
      const pending = this.pending.get(id);
      if (pending === undefined) return;
      this.pending.delete(id);
      const rpcError = message['error'] as { code?: unknown; message?: unknown; data?: unknown } | undefined;
      if (rpcError !== undefined) {
        pending.reject(new CodexRpcError(typeof rpcError.code === 'number' ? rpcError.code : -32603, String(rpcError.message ?? 'error'), rpcError.data));
      } else {
        pending.resolve(message['result']);
      }
    } else if (typeof message['method'] === 'string') {
      this.options.onNotification?.({
        method: message['method'],
        ...('params' in message ? { params: message['params'] } : {}),
      });
    }
  }

  private fail(error: Error, notify: boolean): void {
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
    if (notify && !this.failed) {
      this.process = undefined;
      this.socket?.terminate();
      this.socket = undefined;
      this.server?.kill();
      this.server = undefined;
      this.connecting = undefined;
      this.failed = true;
      this.options.onExit?.(error);
    }
  }
}
