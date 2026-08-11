// Spawn-or-connect daemon client. Discovers a running daemon via
// ~/.vsagent/daemon.json (pid-validated), spawns the bundled daemon detached
// when absent, and maintains a WS JSON-RPC connection with reconnect backoff.

import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';

import type { EventMap, EventName, RpcMethod, RpcRequestMap } from '@vsagent/protocol';

const CONNECT_TIMEOUT_MS = 5_000;
const SPAWN_WAIT_MS = 4_000;
const RECONNECT_BASE_MS = 500;
const RECONNECT_MAX_MS = 15_000;
const RPC_TIMEOUT_MS = 30_000;

interface DaemonInfo {
  port: number;
  token: string;
  pid: number;
  version?: string;
}

type EventListener = <E extends EventName>(method: E, params: EventMap[E]) => void;

export interface DaemonClientOptions {
  /** Absolute path to the bundled daemon.js to spawn when none is running. */
  daemonScriptPath: string;
  vsagentDir?: string;
  onStateChange?: (state: 'connected' | 'connecting' | 'disconnected') => void;
  onEvent?: EventListener;
  log?: (message: string) => void;
}

export class DaemonClient {
  private socket: WebSocket | undefined;
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private reconnectDelay = RECONNECT_BASE_MS;
  private closed = false;
  private readonly vsagentDir: string;

  constructor(private readonly options: DaemonClientOptions) {
    this.vsagentDir = options.vsagentDir ?? join(homedir(), '.vsagent');
  }

  private log(message: string): void {
    this.options.log?.(message);
  }

  async connect(): Promise<void> {
    this.closed = false;
    this.options.onStateChange?.('connecting');
    let info = await this.readInfo();
    if (info === undefined || !(await this.probe(info))) {
      this.log('no live daemon found; spawning');
      await this.spawnDaemon();
      info = await this.waitForInfo();
    }
    if (info === undefined) throw new Error('vsagent daemon did not start');
    await this.open(info);
  }

  private async readInfo(): Promise<DaemonInfo | undefined> {
    try {
      const raw = await readFile(join(this.vsagentDir, 'daemon.json'), 'utf8');
      const info = JSON.parse(raw) as DaemonInfo;
      if (typeof info.port !== 'number' || typeof info.token !== 'string') return undefined;
      return info;
    } catch {
      return undefined;
    }
  }

  private async probe(info: DaemonInfo): Promise<boolean> {
    try {
      const response = await fetch(`http://127.0.0.1:${info.port}/healthz`, {
        signal: AbortSignal.timeout(1_500),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  private async spawnDaemon(): Promise<void> {
    // Scrub debugger/electron env: when the extension host runs under js-debug,
    // NODE_OPTIONS carries its bootloader, which would instrument (and can
    // wedge) the detached daemon.
    const env: NodeJS.ProcessEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
    delete env['NODE_OPTIONS'];
    delete env['VSCODE_INSPECTOR_OPTIONS'];
    const child = spawn(process.execPath, [this.options.daemonScriptPath], {
      detached: true,
      stdio: 'ignore',
      env,
    });
    child.unref();
  }

  private async waitForInfo(): Promise<DaemonInfo | undefined> {
    const deadline = Date.now() + SPAWN_WAIT_MS;
    while (Date.now() < deadline) {
      const info = await this.readInfo();
      if (info !== undefined && (await this.probe(info))) return info;
      await new Promise((r) => setTimeout(r, 200));
    }
    return undefined;
  }

  private async open(info: DaemonInfo): Promise<void> {
    const socket = new WebSocket(`ws://127.0.0.1:${info.port}/rpc?token=${info.token}`);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('daemon connect timeout')), CONNECT_TIMEOUT_MS);
      socket.onopen = () => {
        clearTimeout(timer);
        resolve();
      };
      socket.onerror = () => {
        clearTimeout(timer);
        reject(new Error('daemon connect failed'));
      };
    });

    socket.onmessage = (event) => this.onMessage(String(event.data));
    socket.onclose = () => {
      this.socket = undefined;
      this.failPending(new Error('daemon connection closed'));
      this.options.onStateChange?.('disconnected');
      if (!this.closed) this.scheduleReconnect();
    };
    this.socket = socket;
    this.reconnectDelay = RECONNECT_BASE_MS;
    this.options.onStateChange?.('connected');
  }

  private scheduleReconnect(): void {
    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(this.reconnectDelay * 2, RECONNECT_MAX_MS);
    this.log(`reconnecting in ${delay}ms`);
    setTimeout(() => {
      if (this.closed) return;
      void this.connect().catch(() => this.scheduleReconnect());
    }, delay);
  }

  private onMessage(data: string): void {
    let message: {
      id?: number;
      result?: unknown;
      error?: { code: number; message: string };
      method?: string;
      params?: unknown;
    };
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }
    if (message.id !== undefined) {
      const waiter = this.pending.get(message.id);
      if (waiter === undefined) return;
      this.pending.delete(message.id);
      clearTimeout(waiter.timer);
      if (message.error !== undefined) {
        waiter.reject(new DaemonRpcError(message.error.code, message.error.message));
      } else {
        waiter.resolve(message.result);
      }
    } else if (typeof message.method === 'string') {
      this.options.onEvent?.(
        message.method as EventName,
        message.params as EventMap[EventName],
      );
    }
  }

  private failPending(error: Error): void {
    for (const waiter of this.pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    this.pending.clear();
  }

  call<M extends RpcMethod>(
    method: M,
    params: RpcRequestMap[M]['params'],
  ): Promise<RpcRequestMap[M]['result']> {
    const socket = this.socket;
    if (socket === undefined || socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('daemon not connected'));
    }
    const id = this.nextId++;
    socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`rpc timeout: ${method}`));
      }, RPC_TIMEOUT_MS);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
    });
  }

  get connected(): boolean {
    return this.socket?.readyState === WebSocket.OPEN;
  }

  dispose(): void {
    this.closed = true;
    this.failPending(new Error('client disposed'));
    this.socket?.close();
    this.socket = undefined;
  }
}

export class DaemonRpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}
