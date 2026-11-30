// sessions.markRead and the unread flag on published sessions, over the real
// WebSocket RPC surface.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Session } from '@sessionplane/protocol';

import { DaemonServer } from '../src/server.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-read-rpc-'));
const claudeDir = join(fixtureRoot, '.claude');
const stateDir = join(fixtureRoot, '.sessionplane');
const PROJECT_CWD = '/Users/test/readstate';
const projectDir = join(claudeDir, 'projects', '-Users-test-readstate');
const ONE_DAY_MS = 86_400_000;

let server: DaemonServer;
let port: number;
let token: string;

function writeSession(sessionId: string, timestamp: string): string {
  const path = join(projectDir, `${sessionId}.jsonl`);
  writeFileSync(
    path,
    JSON.stringify({
      type: 'user',
      uuid: `u-${sessionId}`,
      parentUuid: null,
      cwd: PROJECT_CWD,
      timestamp,
      message: { role: 'user', content: 'hello' },
    }) +
      '\n' +
      JSON.stringify({
        type: 'assistant',
        uuid: `a-${sessionId}`,
        parentUuid: `u-${sessionId}`,
        cwd: PROJECT_CWD,
        timestamp,
        message: { role: 'assistant', content: [{ type: 'text', text: 'done' }] },
      }) +
      '\n',
  );
  const when = new Date(timestamp);
  utimesSync(path, when, when);
  return path;
}

beforeAll(async () => {
  mkdirSync(projectDir, { recursive: true });
  // Written before the daemon starts: this history predates the seed time.
  writeSession('aaaaaaaa-0000-0000-0000-000000000001', new Date(Date.now() - ONE_DAY_MS).toISOString());
  server = new DaemonServer({
    claudeDir,
    claudeStateFile: join(fixtureRoot, '.claude.json'),
    stateDir,
    codexHome: undefined,
  });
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
  const pending = new Map<number, (v: { result?: unknown; error?: { code: number; message: string } }) => void>();
  const events: { method: string; params: Record<string, unknown> }[] = [];
  socket.on('message', (data) => {
    const m = JSON.parse(String(data));
    if (m.id !== undefined) {
      pending.get(m.id)?.(m);
      return;
    }
    events.push({ method: m.method, params: m.params });
  });
  return {
    events,
    close: () => socket.close(),
    async call<T>(method: string, params: unknown = {}): Promise<T> {
      const id = nextId++;
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      const response = await new Promise<{ result?: unknown; error?: { code: number; message: string } }>((resolve) =>
        pending.set(id, resolve),
      );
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

describe('session read state over RPC', () => {
  it('lists pre-existing history as read and a newer idle session as unread', async () => {
    const client = await connect();
    const oldId = 'aaaaaaaa-0000-0000-0000-000000000001';
    const newId = 'aaaaaaaa-0000-0000-0000-000000000002';
    const newPath = writeSession(newId, new Date(Date.now() + ONE_DAY_MS).toISOString());
    server.sessions.invalidate();
    const listed = await client.call<Session[]>('sessions.list');
    expect(listed.find((s) => s.sessionId === oldId)?.unread).toBe(false);
    expect(listed.find((s) => s.sessionId === newId)?.unread).toBe(true);

    // Mark read publishes session.updated with unread false and persists.
    await client.call('sessions.markRead', { sessionIds: [newId], read: true });
    await eventually(() =>
      client.events.some(
        (e) => e.method === 'session.updated' && (e.params['session'] as Session).sessionId === newId && (e.params['session'] as Session).unread === false,
      ),
    );
    const persisted = JSON.parse(readFileSync(join(stateDir, 'read-state.json'), 'utf8'));
    expect(persisted.sessions[newId].readAt).toBeDefined();

    // Mark unread flips an old session and republishes it.
    await client.call('sessions.markRead', { sessionIds: [oldId], read: false });
    await eventually(() =>
      client.events.some(
        (e) => e.method === 'session.updated' && (e.params['session'] as Session).sessionId === oldId && (e.params['session'] as Session).unread === true,
      ),
    );
    const relisted = await client.call<Session[]>('sessions.list');
    expect(relisted.find((s) => s.sessionId === oldId)?.unread).toBe(true);

    // Removing the transcript prunes its record on the next full listing.
    unlinkSync(newPath);
    server.sessions.invalidate();
    await client.call<Session[]>('sessions.list');
    const pruned = JSON.parse(readFileSync(join(stateDir, 'read-state.json'), 'utf8'));
    expect(pruned.sessions[newId]).toBeUndefined();
    expect(pruned.sessions[oldId]).toBeDefined();
    client.close();
  });

  it('ignores unknown session ids', async () => {
    const client = await connect();
    await expect(client.call('sessions.markRead', { sessionIds: ['nope'], read: true })).resolves.toEqual({ ok: true });
    client.close();
  });
});
