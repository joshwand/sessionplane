// Latency trace plumbing for sessions.send / interruptAndSend: clientMessageId
// is accepted, and D1/D2 trace lines are written only when tracing is enabled.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { DaemonServer } from '../src/server.js';
import type { UserContentBlock } from '../src/attachments.js';
import type {
  PermissionDecision,
  Runner,
  RunnerEvents,
  RunnerStartOptions,
  RunnerStatus,
} from '../src/runners/runner.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-latency-trace-'));
const SESSION = 'eeeeeeee-1111-2222-3333-444444444444';

interface SentTurn {
  text: string;
  attachments: readonly UserContentBlock[] | undefined;
}

class CapturingRunner implements Runner {
  readonly kind = 'capture';
  status: RunnerStatus = 'starting';
  readonly turns: SentTurn[] = [];
  constructor(readonly events: RunnerEvents) {}

  async start(_options: RunnerStartOptions): Promise<void> {
    this.status = 'idle';
    this.events.onStatus('idle');
  }

  send(text: string, attachments?: readonly UserContentBlock[]): void {
    this.turns.push({ text, attachments });
    this.status = 'running';
    this.events.onStatus('running');
  }

  async setPermissionMode(_mode: string): Promise<void> {}

  respondPermission(_requestId: string, _decision: PermissionDecision): boolean {
    return false;
  }

  async interrupt(): Promise<void> {
    this.status = 'idle';
    this.events.onStatus('idle');
  }

  async stop(): Promise<void> {
    this.status = 'exited';
    this.events.onStatus('exited');
  }
}

let server: DaemonServer;
let port: number;
let token: string;
let lastRunner: CapturingRunner | undefined;

beforeAll(async () => {
  const projectDir = join(fixtureRoot, '.claude', 'projects', '-Users-test-trace');
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(
    join(projectDir, `${SESSION}.jsonl`),
    JSON.stringify({
      type: 'user',
      uuid: 'u1',
      parentUuid: null,
      sessionId: SESSION,
      cwd: '/Users/test/trace',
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
    lastRunner = new CapturingRunner(events);
    return lastRunner;
  };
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
  const pending = new Map<
    number,
    (v: { result?: unknown; error?: { code: number; message: string } }) => void
  >();
  socket.on('message', (data) => {
    const m = JSON.parse(String(data));
    if (m.id !== undefined) pending.get(m.id)?.(m);
  });
  return {
    close: () => socket.close(),
    async call<T>(method: string, params: unknown = {}): Promise<T> {
      const id = nextId++;
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      const response = await new Promise<{
        result?: unknown;
        error?: { code: number; message: string };
      }>((resolve) => pending.set(id, resolve));
      if (response.error) throw Object.assign(new Error(response.error.message), { code: response.error.code });
      return response.result as T;
    },
  };
}


const TRACE_ENV = 'SESSIONPLANE_TRACE_LATENCY';

function daemonLog(): string {
  return readFileSync(join(fixtureRoot, '.sessionplane', 'daemon.log'), 'utf8');
}

describe('sessions.send clientMessageId', () => {
  afterEach(() => {
    delete process.env[TRACE_ENV];
  });

  it('accepts clientMessageId and behaves identically with tracing off', async () => {
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION });
    const result = await client.call('sessions.send', { sessionId: SESSION, text: 'hi', clientMessageId: 'off-1' });
    expect(result).toEqual({ ok: true });
    expect(lastRunner?.turns.at(-1)).toEqual({ text: 'hi', attachments: undefined });
    expect(daemonLog()).not.toContain('off-1');
    client.close();
  });

  it('logs D1 and D2 with the id when SESSIONPLANE_TRACE_LATENCY=1', async () => {
    process.env[TRACE_ENV] = '1';
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION });
    await client.call('sessions.send', { sessionId: SESSION, text: 'traced', clientMessageId: 'on-1' });
    const lines = daemonLog().split('\n').filter((l) => l.includes('latency-trace') && l.includes('on-1'));
    expect(lines.some((l) => l.includes('"mark":"D1"'))).toBe(true);
    expect(lines.some((l) => l.includes('"mark":"D2"'))).toBe(true);
    expect(lastRunner?.turns.at(-1)?.text).toBe('traced');
    client.close();
  });

  it('accepts clientMessageId on interruptAndSend', async () => {
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION });
    const result = await client.call('sessions.interruptAndSend', { sessionId: SESSION, text: 'ias', clientMessageId: 'ias-1' });
    expect(result).toEqual({ ok: true });
    client.close();
  });
});
