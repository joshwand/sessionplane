// Session spend. The substrate reports a running total per run, not a
// per-turn charge, and a run starts over from zero on every resume and on a
// mid-session reset — so the daemon banks finished runs rather than showing
// whichever run reported last. Nothing on disk carries cost, so a session
// this daemon has never driven reports no figure at all rather than $0.00.

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DaemonServer } from '../src/server.js';
import { costUsdOfResult } from '../src/runners/claude-sdk.js';
import type {
  PermissionDecision,
  Runner,
  RunnerEvents,
  RunnerStartOptions,
  RunnerStatus,
} from '../src/runners/runner.js';
import type { SDKResultMessage } from '@anthropic-ai/claude-agent-sdk';
import type { Session } from '@sessionplane/protocol';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-cost-'));
const PROJECT_CWD = join(fixtureRoot, 'repo');

class ScriptedRunner implements Runner {
  static last: ScriptedRunner | undefined;
  readonly kind = 'scripted';
  status: RunnerStatus = 'starting';

  constructor(readonly events: RunnerEvents) {
    ScriptedRunner.last = this;
  }

  async start(_options: RunnerStartOptions): Promise<void> {
    this.status = 'idle';
    this.events.onStatus('idle');
  }

  send(_text: string): void {
    this.to('running');
  }

  /** A finished turn, reporting the run's cumulative spend. */
  finishTurn(runTotalUsd: number): void {
    this.events.onCostUsd?.(runTotalUsd);
  }

  to(status: RunnerStatus): void {
    this.status = status;
    this.events.onStatus(status);
  }

  respondPermission(_requestId: string, _decision: PermissionDecision): boolean {
    return true;
  }

  async interrupt(): Promise<void> {}
  async setPermissionMode(_mode: string): Promise<void> {}
  async stop(): Promise<void> {
    this.to('exited');
  }
}

let server: DaemonServer;
let port: number;
let token: string;

beforeAll(async () => {
  mkdirSync(PROJECT_CWD, { recursive: true });
  mkdirSync(join(fixtureRoot, '.claude', 'projects'), { recursive: true });
  server = new DaemonServer({
    claudeDir: join(fixtureRoot, '.claude'),
    claudeStateFile: join(fixtureRoot, '.claude.json'),
    stateDir: join(fixtureRoot, '.sessionplane'),
  });
  server.runnerFactory = (events) => new ScriptedRunner(events);
  const info = await server.listen();
  port = info.port;
  token = info.token;
});

afterAll(async () => {
  await server.close();
  rmSync(fixtureRoot, { recursive: true, force: true });
});

async function connect() {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc?token=${token}`);
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  let nextId = 1;
  const pending = new Map<number, (v: { result?: unknown; error?: unknown }) => void>();
  const updates: Session[] = [];
  socket.on('message', (data) => {
    const m = JSON.parse(String(data));
    if (m.id !== undefined) pending.get(m.id)?.(m);
    else if (m.method === 'session.updated') updates.push(m.params.session as Session);
  });
  return {
    updates,
    close: () => socket.close(),
    async call<T>(method: string, params: unknown = {}): Promise<T> {
      const id = nextId++;
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      const response = await new Promise<{ result?: unknown; error?: unknown }>((resolve) =>
        pending.set(id, resolve),
      );
      if (response.error) throw new Error(JSON.stringify(response.error));
      return response.result as T;
    },
  };
}

async function eventually(check: () => boolean, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  expect(check()).toBe(true);
}

/** The latest published record for a session. */
function latest(updates: Session[], sessionId: string): Session | undefined {
  return updates.filter((s) => s.sessionId === sessionId).pop();
}

describe('what a result message contributes', () => {
  const base = { type: 'result', subtype: 'success' } as unknown as SDKResultMessage;

  it('takes the SDK dollar total, which already covers subagents', () => {
    const result = {
      ...base,
      total_cost_usd: 0.42,
      modelUsage: { 'claude-opus-4-6': { costUSD: 0.3 }, 'claude-haiku-4': { costUSD: 0.12 } },
    } as unknown as SDKResultMessage;
    expect(costUsdOfResult(result)).toBe(0.42);
  });

  it('falls back to per-model dollars when the total is missing', () => {
    const result = {
      ...base,
      modelUsage: { 'claude-opus-4-6': { costUSD: 0.25 }, 'claude-haiku-4': { costUSD: 0.05 } },
    } as unknown as SDKResultMessage;
    expect(costUsdOfResult(result)).toBeCloseTo(0.3, 10);
  });

  it('reports nothing for the zeroed values a crash result carries', () => {
    const crashed = {
      ...base,
      subtype: 'error_during_execution',
      total_cost_usd: 0,
      modelUsage: {},
    } as unknown as SDKResultMessage;
    expect(costUsdOfResult(crashed)).toBeUndefined();
    expect(costUsdOfResult({ ...base } as unknown as SDKResultMessage)).toBeUndefined();
  });
});

describe('session spend on the wire', () => {
  it('carries no figure at all until a turn has reported one', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: Session }>('sessions.create', {
      cwd: PROJECT_CWD,
    });
    // A session nobody has spent anything on must not read $0.00: the store
    // has no cost to give, and a wrong zero beside a dollar sign is worse
    // than no number.
    expect(session.costUsd).toBeUndefined();
    const rows = await client.call<Session[]>('sessions.list', {});
    expect(rows.find((s) => s.sessionId === session.sessionId)?.costUsd).toBeUndefined();
    client.close();
  });

  it('reports the running total, replacing rather than summing it', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: Session }>('sessions.create', {
      cwd: PROJECT_CWD,
    });
    const runner = ScriptedRunner.last;
    expect(runner).toBeDefined();

    runner?.finishTurn(0.12);
    await eventually(() => latest(client.updates, session.sessionId)?.costUsd === 0.12);

    // The next result carries the run's total so far, not the turn's charge.
    // Summing would bill 0.42 for a run that has spent 0.3.
    runner?.finishTurn(0.3);
    await eventually(() => latest(client.updates, session.sessionId)?.costUsd === 0.3);

    const rows = await client.call<Session[]>('sessions.list', {});
    expect(rows.find((s) => s.sessionId === session.sessionId)?.costUsd).toBe(0.3);
    client.close();
  });

  it('banks the run so far when the total resets mid-session', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: Session }>('sessions.create', {
      cwd: PROJECT_CWD,
    });
    const runner = ScriptedRunner.last;
    runner?.finishTurn(0.5);
    await eventually(() => latest(client.updates, session.sessionId)?.costUsd === 0.5);

    // /clear resets the SDK's running total. The money was still spent.
    runner?.finishTurn(0.02);
    await eventually(() => latest(client.updates, session.sessionId)?.costUsd === 0.52);
    runner?.finishTurn(0.07);
    await eventually(() => latest(client.updates, session.sessionId)?.costUsd === 0.57);
    client.close();
  });

  it('keeps what a run spent after its runner exits, and adds the next run to it', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: Session }>('sessions.create', {
      cwd: PROJECT_CWD,
    });
    const first = ScriptedRunner.last;
    first?.finishTurn(0.25);
    await eventually(() => latest(client.updates, session.sessionId)?.costUsd === 0.25);

    // The runner dies. Its model and context overlay go with it; the spend
    // does not, because the money is still gone.
    first?.to('exited');
    await eventually(() => latest(client.updates, session.sessionId)?.costUsd === 0.25);

    await client.call('sessions.resume', { sessionId: session.sessionId });
    const second = ScriptedRunner.last;
    expect(second).not.toBe(first);
    // A fresh run reports from zero again; the first run's 0.25 stands under it.
    second?.finishTurn(0.1);
    await eventually(() => latest(client.updates, session.sessionId)?.costUsd === 0.35);
    client.close();
  });

  it('rounds away the float noise of repeated addition', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: Session }>('sessions.create', {
      cwd: PROJECT_CWD,
    });
    const runner = ScriptedRunner.last;
    runner?.finishTurn(0.2);
    await eventually(() => latest(client.updates, session.sessionId)?.costUsd === 0.2);
    // A reset banks 0.2 and starts again at 0.1, and 0.2 + 0.1 is
    // 0.30000000000000004 before rounding.
    expect(0.2 + 0.1).not.toBe(0.3);
    runner?.finishTurn(0.1);
    await eventually(() => latest(client.updates, session.sessionId)?.costUsd !== 0.2);
    const shown = latest(client.updates, session.sessionId)?.costUsd;
    expect(shown).toBe(0.3);
    expect(String(shown)).toBe('0.3');
    client.close();
  });
});
