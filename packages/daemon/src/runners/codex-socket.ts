import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import WebSocket from 'ws';

import type { CodexProcess } from './codex-app-server.js';
import { appServerArgs } from './codex-app-server.js';
import { currentProcessIdentity, processIdentity, type ProcessIdentity } from './codex-orphans.js';

/** How long to wait for a freshly launched app-server to accept connections. */
export const CODEX_SOCKET_CONNECT_TIMEOUT_MS = 15_000;
/** Pause between connection attempts while the app-server is still binding its socket. */
export const CODEX_SOCKET_RETRY_INTERVAL_MS = 50;
/** Longest stderr tail kept for launch failure messages. */
const STDERR_TAIL_BYTES = 2_000;
/** Name of the file recording who owns the server in a socket directory. */
export const CODEX_SERVER_PIDFILE = 'server.json';
/** `sun_path` capacity including the terminating NUL. */
const SOCKET_PATH_LIMITS: Partial<Record<NodeJS.Platform, number>> = { darwin: 104, linux: 108 };
const DEFAULT_SOCKET_PATH_LIMIT = 104;
/** Release in which `--listen unix://` was verified; older builds may reject it. */
export const CODEX_SOCKET_TESTED_VERSION = '0.160.0';

export interface LaunchCodexServerOptions {
  executable: string;
  socketPath: string;
  env?: NodeJS.ProcessEnv | undefined;
  configOverrides?: readonly string[] | undefined;
  /** Test seam replacing the real launch. */
  spawnProcess?: (() => CodexProcess) | undefined;
  onStderr(text: string): void;
  onExit(error: Error): void;
}

/** The server exited before or after the socket was usable. */
export class CodexServerExitError extends Error {
  constructor(message: string, readonly stderrTail: string) { super(message); }
}

export interface LaunchedCodexServer {
  /** Resolves when the server process exits; used to stop connection retries. */
  readonly exited: Promise<CodexServerExitError>;
  kill(): void;
}

/** Argument vector for an app-server listening on a Unix socket. */
export function appServerSocketArgs(socketPath: string, configOverrides?: readonly string[]): string[] {
  const [subcommand, ...overrides] = appServerArgs(configOverrides);
  return [subcommand!, '--listen', `unix://${socketPath}`, ...overrides];
}

/** Rejects socket paths the kernel would truncate or refuse. */
export function assertSocketPathLength(socketPath: string): void {
  const limit = SOCKET_PATH_LIMITS[process.platform] ?? DEFAULT_SOCKET_PATH_LIMIT;
  const length = Buffer.byteLength(socketPath);
  if (length >= limit) {
    throw new Error(`Codex socket path is ${length} bytes, over the ${limit - 1}-byte limit: ${socketPath}`);
  }
}

/**
 * Starts `codex app-server --listen unix://<path>` as a child of the caller. A
 * pidfile next to the socket records the child and its owner so a later daemon can
 * recognise the child as an orphan if this process dies without cleaning up.
 */
export function launchCodexServer(options: LaunchCodexServerOptions): LaunchedCodexServer {
  const child = options.spawnProcess?.() ?? spawn(options.executable, appServerSocketArgs(options.socketPath, options.configOverrides), {
    stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, ...options.env },
  }) as unknown as CodexProcess;
  if (child.pid !== undefined && options.spawnProcess === undefined) {
    const server: ProcessIdentity | undefined = processIdentity(child.pid);
    const owner = currentProcessIdentity();
    if (server !== undefined) {
      try { writeFileSync(join(dirname(options.socketPath), CODEX_SERVER_PIDFILE), JSON.stringify({ server, owner })); } catch { /* sweep falls back to the directory age */ }
    }
  }
  let intentional = false;
  let stderrTail = '';
  let report!: (error: CodexServerExitError) => void;
  const exited = new Promise<CodexServerExitError>((resolve) => { report = resolve; });
  const finish = (message: string): void => {
    const error = new CodexServerExitError(stderrTail.length === 0 ? message : `${message}: ${stderrTail.trim()}`, stderrTail);
    report(error);
    if (!intentional) options.onExit(error);
  };
  child.stderr.setEncoding?.('utf8');
  child.stderr.on('data', (chunk) => {
    const text = String(chunk);
    stderrTail = (stderrTail + text).slice(-STDERR_TAIL_BYTES);
    options.onStderr(text);
  });
  child.once('error', (error) => finish(error.message));
  child.once('exit', (code, signal) => finish(`codex app-server exited (${signal ?? code ?? 'unknown'})`));
  return {
    exited,
    kill: () => {
      intentional = true;
      child.kill('SIGTERM');
    },
  };
}

/** Message appended when the server exits before its socket accepts connections. */
export function socketLaunchHint(): string {
  return `The Codex CLI must support \`app-server --listen unix://PATH\` (verified with ${CODEX_SOCKET_TESTED_VERSION}); upgrade Codex if it rejected the flag.`;
}

/**
 * Connects to an app-server's Unix socket, which speaks WebSocket with one JSON-RPC
 * message per text frame. Retries until the socket exists, the server exits, or the
 * timeout elapses; each attempt is itself bounded by the remaining time.
 */
export async function connectCodexSocket(socketPath: string, serverExited: Promise<CodexServerExitError>, timeoutMs = CODEX_SOCKET_CONNECT_TIMEOUT_MS): Promise<WebSocket> {
  const deadline = Date.now() + timeoutMs;
  let exitError: CodexServerExitError | undefined;
  void serverExited.then((error) => { exitError = error; });
  let lastError: Error | undefined;
  while (exitError === undefined && Date.now() < deadline) {
    try {
      return await openOnce(socketPath, Math.max(1, deadline - Date.now()));
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      if ((lastError as NodeJS.ErrnoException).code === 'ENAMETOOLONG') throw lastError;
      await new Promise((resolve) => setTimeout(resolve, CODEX_SOCKET_RETRY_INTERVAL_MS));
    }
  }
  if (exitError !== undefined) throw new Error(`${exitError.message}. ${socketLaunchHint()}`);
  throw new Error(`Could not connect to codex app-server socket ${socketPath}: ${lastError?.message ?? 'timed out'}`);
}

function openOnce(socketPath: string, remainingMs: number): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws+unix://${socketPath}`, { handshakeTimeout: remainingMs });
    socket.once('open', () => { socket.removeAllListeners('error'); resolve(socket); });
    socket.once('error', (error) => { socket.terminate(); reject(error); });
  });
}
