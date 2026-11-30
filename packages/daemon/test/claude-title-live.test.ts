// A title marker appended to a live Claude transcript, or written during a
// turn, reaches clients as a session.updated carrying the new title.

import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DaemonServer } from '../src/server.js';
import type {
  PermissionDecision,
  Runner,
  RunnerEvents,
  RunnerStartOptions,
  RunnerStatus,
} from '../src/runners/runner.js';
import type { Session } from '@sessionplane/protocol';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-claude-title-'));
const PROJECT_CWD = join(fixtureRoot, 'repo');

/** A runner the test drives by hand through its recorded events. */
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

  /** Move the runner to a status and announce it, as the SDK loop would. */
  to(status: RunnerStatus): void {
    this.status = status;
    this.events.onStatus(status);
  }

  requestPermission(requestId: string, toolName: string): void {
    this.events.onPermissionRequest({ requestId, toolName, input: {} });
  }

  respondPermission(requestId: string, _decision: PermissionDecision): boolean {
    this.events.onPermissionResolved(requestId);
    return true;
  }

  async interrupt(): Promise<void> {}
  async setPermissionMode(_mode: string): Promise<void> {}
  async stop(): Promise<void> {
    this.to('exited');
  }
}

let server: DaemonServer;
let transcripts: Array<{ sessionId: string; path: string }> = [];
let port: number;
let token: string;

beforeAll(async () => {
  mkdirSync(PROJECT_CWD, { recursive: true });
  mkdirSync(join(fixtureRoot, '.claude', 'projects'), { recursive: true });
  transcripts = [writeTranscript(), writeTranscript(), writeTranscript(), writeTranscript(), writeTranscript()];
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

interface Notification {
  method: string;
  params: Record<string, unknown>;
}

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
  const updates: Session[] = [];
  const events: Notification[] = [];
  socket.on('message', (data) => {
    const m = JSON.parse(String(data));
    if (m.id !== undefined) {
      pending.get(m.id)?.(m);
      return;
    }
    events.push({ method: m.method, params: m.params });
    if (m.method === 'session.updated') updates.push(m.params.session as Session);
  });
  return {
    updates,
    events,
    close: () => socket.close(),
    async call<T>(method: string, params: unknown = {}): Promise<T> {
      const id = nextId++;
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      const response = await new Promise<{
        result?: unknown;
        error?: { code: number; message: string };
      }>((resolve) => pending.set(id, resolve));
      if (response.error) throw new Error(`${response.error.code}: ${response.error.message}`);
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

const TITLE_DEBOUNCE_WAIT_MS = 600;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let sessionCounter = 0;

/** Write a one-prompt Claude transcript where the store will find it. */
function writeTranscript(): { sessionId: string; path: string } {
  const sessionId = `cccccccc-0000-4000-8000-${String(++sessionCounter).padStart(12, '0')}`;
  const dir = join(fixtureRoot, '.claude', 'projects', PROJECT_CWD.replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${sessionId}.jsonl`);
  writeFileSync(
    path,
    JSON.stringify({
      type: 'user',
      uuid: `u-${sessionId}`,
      parentUuid: null,
      sessionId,
      cwd: PROJECT_CWD,
      timestamp: '2026-08-01T00:00:00.000Z',
      message: { role: 'user', content: 'first prompt text' },
    }) + '\n',
  );
  return { sessionId, path };
}

const titleLine = (type: string, key: string, value: string, sessionId: string) =>
  JSON.stringify({ type, [key]: value, sessionId }) + '\n';

describe('claude title changes are published', () => {
  it('a custom-title appended to an open feed republishes with the new title', async () => {
    const { sessionId, path } = transcripts.shift()!;
    const client = await connect();
    await client.call('sessions.subscribe', { sessionId });
    appendFileSync(path, titleLine('custom-title', 'customTitle', 'Renamed X', sessionId));
    await eventually(() => client.updates.some((s) => s.sessionId === sessionId && s.title === 'Renamed X'));
    client.close();
  });

  it('a burst of markers produces one publish carrying the last title', async () => {
    const { sessionId, path } = transcripts.shift()!;
    const client = await connect();
    await client.call('sessions.subscribe', { sessionId });
    const before = client.updates.filter((s) => s.sessionId === sessionId).length;
    appendFileSync(path, titleLine('ai-title', 'aiTitle', 'AI one', sessionId));
    appendFileSync(path, titleLine('custom-title', 'customTitle', 'Custom two', sessionId));
    await sleep(TITLE_DEBOUNCE_WAIT_MS);
    const after = client.updates.filter((s) => s.sessionId === sessionId).slice(before);
    expect(after).toHaveLength(1);
    expect(after[0]?.title).toBe('Custom two');
    client.close();
  });

  it('a later ai-title does not override an earlier custom-title', async () => {
    const { sessionId, path } = transcripts.shift()!;
    const client = await connect();
    await client.call('sessions.subscribe', { sessionId });
    appendFileSync(path, titleLine('custom-title', 'customTitle', 'Title A', sessionId));
    await eventually(() => client.updates.some((s) => s.sessionId === sessionId && s.title === 'Title A'));
    const before = client.updates.length;
    appendFileSync(path, titleLine('ai-title', 'aiTitle', 'Title B', sessionId));
    await sleep(TITLE_DEBOUNCE_WAIT_MS);
    const later = client.updates.slice(before).filter((s) => s.sessionId === sessionId);
    expect(later.every((s) => s.title === 'Title A')).toBe(true);
    client.close();
  });

  it('a title push during a running turn keeps the running status', async () => {
    const { sessionId, path } = transcripts.shift()!;
    const client = await connect();
    await client.call('sessions.resume', { sessionId });
    const runner = ScriptedRunner.last;
    await client.call('sessions.subscribe', { sessionId });
    runner?.to('running');
    await eventually(() => client.updates.some((s) => s.sessionId === sessionId && s.status === 'running'));
    appendFileSync(path, titleLine('custom-title', 'customTitle', 'Mid turn', sessionId));
    await eventually(() => client.updates.some((s) => s.sessionId === sessionId && s.title === 'Mid turn'));
    const pushed = client.updates.filter((s) => s.sessionId === sessionId && s.title === 'Mid turn');
    expect(pushed.every((s) => s.status === 'running')).toBe(true);
    client.close();
  });

  it('a later status broadcast keeps the new title', async () => {
    const { sessionId, path } = transcripts.shift()!;
    const client = await connect();
    await client.call('sessions.resume', { sessionId });
    const runner = ScriptedRunner.last;
    await client.call('sessions.subscribe', { sessionId });
    appendFileSync(path, titleLine('custom-title', 'customTitle', 'Sticky title', sessionId));
    await eventually(() => client.updates.some((s) => s.sessionId === sessionId && s.title === 'Sticky title'));
    const before = client.updates.length;
    runner?.to('running');
    await eventually(() =>
      client.updates.slice(before).some((s) => s.sessionId === sessionId && s.status === 'running'),
    );
    const flap = client.updates.slice(before).filter((s) => s.sessionId === sessionId);
    expect(flap.every((s) => s.title === 'Sticky title')).toBe(true);
    client.close();
  });
});
