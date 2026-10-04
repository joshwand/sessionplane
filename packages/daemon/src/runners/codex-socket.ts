import { spawn } from 'node:child_process';

import WebSocket from 'ws';

import type { CodexProcess } from './codex-app-server.js';
import { appServerArgs } from './codex-app-server.js';

/** How long to wait for a freshly launched app-server to accept connections. */
export const CODEX_SOCKET_CONNECT_TIMEOUT_MS = 15_000;
/** Pause between connection attempts while the app-server is still binding its socket. */
export const CODEX_SOCKET_RETRY_INTERVAL_MS = 50;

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

export interface LaunchedCodexServer {
  /** Resolves when the server process exits; used to stop connection retries. */
  readonly exited: Promise<Error>;
  kill(): void;
}

/** Argument vector for an app-server listening on a Unix socket. */
export function appServerSocketArgs(socketPath: string, configOverrides?: readonly string[]): string[] {
  const [subcommand, ...overrides] = appServerArgs(configOverrides);
  return [subcommand!, '--listen', `unix://${socketPath}`, ...overrides];
}

/** Starts `codex app-server --listen unix://<path>` as a child of the caller. */
export function launchCodexServer(options: LaunchCodexServerOptions): LaunchedCodexServer {
  const child = options.spawnProcess?.() ?? spawn(options.executable, appServerSocketArgs(options.socketPath, options.configOverrides), {
    stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, ...options.env },
  }) as unknown as CodexProcess;
  let intentional = false;
  let report!: (error: Error) => void;
  const exited = new Promise<Error>((resolve) => { report = resolve; });
  const finish = (error: Error): void => {
    report(error);
    if (!intentional) options.onExit(error);
  };
  child.stderr.setEncoding?.('utf8');
  child.stderr.on('data', (chunk) => options.onStderr(String(chunk)));
  child.once('error', (error) => finish(error));
  child.once('exit', (code, signal) => finish(new Error(`codex app-server exited (${signal ?? code ?? 'unknown'})`)));
  return {
    exited,
    kill: () => {
      intentional = true;
      child.kill('SIGTERM');
    },
  };
}

/**
 * Connects to an app-server's Unix socket, which speaks WebSocket with one JSON-RPC
 * message per text frame. Retries until the socket exists, the server exits, or the
 * timeout elapses.
 */
export async function connectCodexSocket(socketPath: string, serverExited: Promise<Error>): Promise<WebSocket> {
  const deadline = Date.now() + CODEX_SOCKET_CONNECT_TIMEOUT_MS;
  let exitError: Error | undefined;
  void serverExited.then((error) => { exitError = error; });
  let lastError: Error | undefined;
  while (exitError === undefined && Date.now() < deadline) {
    try {
      return await openOnce(socketPath);
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      await new Promise((resolve) => setTimeout(resolve, CODEX_SOCKET_RETRY_INTERVAL_MS));
    }
  }
  throw exitError ?? new Error(`Could not connect to codex app-server socket ${socketPath}: ${lastError?.message ?? 'timed out'}`);
}

function openOnce(socketPath: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws+unix://${socketPath}`);
    socket.once('open', () => { socket.removeAllListeners('error'); resolve(socket); });
    socket.once('error', (error) => { socket.terminate(); reject(error); });
  });
}
