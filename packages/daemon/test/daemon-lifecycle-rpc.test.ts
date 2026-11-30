// Build-stamp reporting and the daemon.shutdown RPC, over the real WS path.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { RpcErrorCodes } from '@sessionplane/protocol';
import type { DaemonStatus } from '@sessionplane/protocol';

import { DEV_BUILD_ID } from '../src/build-info.js';
import { DaemonServer } from '../src/server.js';
import type {
  ModelChoice,
  PermissionDecision,
  Runner,
  RunnerContextUsage,
  RunnerEvents,
  RunnerStartOptions,
  RunnerStatus,
} from '../src/runners/runner.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-lifecycle-'));
const SESSION = 'dddddddd-1111-2222-3333-555555555555';

/** Runner whose status the test drives directly; no turn scripting needed. */
class StatusRunner implements Runner {
  readonly kind = 'status';
  status: RunnerStatus = 'idle';
  constructor(readonly events: RunnerEvents) {}

  async start(_options: RunnerStartOptions): Promise<void> {
    this.status = 'idle';
    this.events.onStatus('idle');
  }
  async setPermissionMode(_mode: string): Promise<void> {}
  async setModel(_model: string): Promise<void> {}
  async listModels(): Promise<ModelChoice[]> {
    return [];
  }
  async getContextUsage(): Promise<RunnerContextUsage> {
    return { usedTokens: 0 };
  }
  send(_text: string): void {}
  respondPermission(_requestId: string, _decision: PermissionDecision): boolean {
    return false;
  }
  async interrupt(): Promise<void> {}
  async stop(): Promise<void> {
    this.status = 'exited';
    this.events.onStatus('exited');
  }

  setStatus(status: RunnerStatus): void {
    this.status = status;
    this.events.onStatus(status);
  }
}

let server: DaemonServer;
let port: number;
let token: string;
let lastRunner: StatusRunner | undefined;
let shutdownReasons: string[] = [];
let retireCalls = 0;

beforeAll(async () => {
  const projectDir = join(fixtureRoot, '.claude', 'projects', '-Users-test-lifecycle');
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(
    join(projectDir, `${SESSION}.jsonl`),
    JSON.stringify({
      type: 'user',
      uuid: 'u1',
      parentUuid: null,
      sessionId: SESSION,
      cwd: '/Users/test/lifecycle',
      timestamp: '2026-08-01T00:00:00.000Z',
      message: { role: 'user', content: 'hello' },
    }) + '\n',
  );
  server = new DaemonServer({
    claudeDir: join(fixtureRoot, '.claude'),
    claudeStateFile: join(fixtureRoot, '.claude.json'),
    stateDir: join(fixtureRoot, '.sessionplane'),
  });
  server.runnerFactory = (events) => {
    lastRunner = new StatusRunner(events);
    return lastRunner;
  };
  server.onShutdownRequested = (reason) => shutdownReasons.push(reason);
  server.onRetireWhenIdle = () => {
    retireCalls += 1;
  };
  const info = await server.listen();
  port = info.port;
  token = info.token;
});

afterAll(async () => {
  await server.close();
  rmSync(fixtureRoot, { recursive: true, force: true });
});

beforeEach(() => {
  shutdownReasons = [];
  retireCalls = 0;
});

interface RpcResponse {
  result?: unknown;
  error?: { code: number; message: string };
}

async function connect() {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc?token=${token}`);
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  let nextId = 1;
  const pending = new Map<number, (v: RpcResponse) => void>();
  socket.on('message', (data) => {
    const m = JSON.parse(String(data));
    if (m.id !== undefined) pending.get(m.id)?.(m);
  });
  return {
    close: () => socket.close(),
    async call<T>(method: string, params: unknown = {}): Promise<T> {
      const id = nextId++;
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      const response = await new Promise<RpcResponse>((resolve) => pending.set(id, resolve));
      if (response.error) throw new Error(`${response.error.code}: ${response.error.message}`);
      return response.result as T;
    },
  };
}

/** Waits for the shutdown hook, which the handler defers past the reply. */
async function settle(): Promise<void> {
  await new Promise((r) => setTimeout(r, 20));
}

describe('daemon.status build stamp', () => {
  it('reports buildId and startedAt alongside version and pid', async () => {
    const client = await connect();
    const status = await client.call<DaemonStatus>('daemon.status');
    expect(status.version).toBe('0.0.1');
    expect(status.pid).toBe(process.pid);
    // Tests run unbundled, so the stamp falls back to the dev marker.
    expect(status.buildId).toBe(DEV_BUILD_ID);
    expect(status.startedAt).toBe(server.startedAt);
    client.close();
  });
});

describe('daemon.shutdown', () => {
  it('shuts down when no runner holds live work', async () => {
    const client = await connect();
    await expect(client.call('daemon.shutdown')).resolves.toEqual({ ok: true });
    await settle();
    expect(shutdownReasons).toHaveLength(1);
    client.close();
  });

  it('refuses with DaemonBusy while a runner is mid-turn', async () => {
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION });
    lastRunner?.setStatus('running');

    await expect(client.call('daemon.shutdown')).rejects.toThrow(
      new RegExp(String(RpcErrorCodes.DaemonBusy)),
    );
    expect(shutdownReasons).toHaveLength(0);
    client.close();
  });

  it('refuses while a runner waits on a permission decision', async () => {
    const client = await connect();
    lastRunner?.setStatus('needs-input');
    await expect(client.call('daemon.shutdown')).rejects.toThrow(
      new RegExp(String(RpcErrorCodes.DaemonBusy)),
    );
    client.close();
  });

  it('force overrides a mid-turn refusal', async () => {
    const client = await connect();
    lastRunner?.setStatus('running');
    await expect(client.call('daemon.shutdown', { force: true })).resolves.toEqual({ ok: true });
    await settle();
    expect(shutdownReasons).toHaveLength(1);
    client.close();
  });

  it('whenIdle arms retirement instead of shutting down mid-turn', async () => {
    const client = await connect();
    lastRunner?.setStatus('running');
    await expect(client.call('daemon.shutdown', { whenIdle: true })).resolves.toEqual({ ok: true });
    await settle();
    expect(retireCalls).toBe(1);
    expect(shutdownReasons).toHaveLength(0);
    lastRunner?.setStatus('idle');
    client.close();
  });
});

describe('daemon.shutdown teardown race', () => {
  /**
   * Reproduces the TOCTOU window: a client's sessions.resume registers a
   * runner between the daemon.shutdown reply and its deferred teardown hook.
   * scheduleTeardown is overridden to capture the deferred callback instead
   * of firing it via a real timer, so the race is deterministic rather than
   * hoping a setTimeout(0) loses to two WS round trips.
   */
  it('aborts the deferred teardown when a runner appears before it fires', async () => {
    let pendingTeardown: (() => void) | undefined;
    const raceServer = new DaemonServer(server.env, undefined, {
      scheduleTeardown: (fn) => {
        pendingTeardown = fn;
      },
    });
    let raceRunner: StatusRunner | undefined;
    raceServer.runnerFactory = (events) => {
      raceRunner = new StatusRunner(events);
      return raceRunner;
    };
    const raceShutdownReasons: string[] = [];
    raceServer.onShutdownRequested = (reason) => raceShutdownReasons.push(reason);
    const info = await raceServer.listen();
    const client = new WebSocket(`ws://127.0.0.1:${info.port}/rpc?token=${info.token}`);
    await new Promise<void>((resolve, reject) => {
      client.once('open', resolve);
      client.once('error', reject);
    });
    let nextId = 1;
    const pending = new Map<number, (v: RpcResponse) => void>();
    client.on('message', (data) => {
      const m = JSON.parse(String(data));
      if (m.id !== undefined) pending.get(m.id)?.(m);
    });
    const call = async <T>(method: string, params: unknown = {}): Promise<T> => {
      const id = nextId++;
      client.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      const response = await new Promise<RpcResponse>((resolve) => pending.set(id, resolve));
      if (response.error) throw new Error(`${response.error.code}: ${response.error.message}`);
      return response.result as T;
    };

    await expect(call('daemon.shutdown')).resolves.toEqual({ ok: true });
    expect(pendingTeardown).toBeDefined();
    // The race: a runner starts mid-turn after the reply, before teardown runs.
    await call('sessions.resume', { sessionId: SESSION });
    raceRunner?.setStatus('running');

    pendingTeardown?.();
    expect(raceShutdownReasons).toHaveLength(0);

    raceRunner?.setStatus('idle');
    client.close();
    await raceServer.close();
  });
});

describe('idle predicate on the server', () => {
  it('counts connected clients and live runners as busy', async () => {
    const client = await connect();
    expect(server.busy).toBe(true);
    lastRunner?.setStatus('idle');
    client.close();
    await settle();
    expect(server.clientCount).toBe(0);
    expect(server.hasLiveWork).toBe(false);
    expect(server.busy).toBe(false);

    lastRunner?.setStatus('running');
    expect(server.hasLiveWork).toBe(true);
    expect(server.busy).toBe(true);
    lastRunner?.setStatus('idle');
  });
});
