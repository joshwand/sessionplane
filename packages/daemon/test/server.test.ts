import { appendFileSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ChatItem, Session } from '@sessionplane/protocol';

import { DaemonServer } from '../src/server.js';
import { backupHashForPath } from '../src/file-history.js';
import type { DaemonEnv } from '../src/env.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-daemon-'));
const claudeDir = join(fixtureRoot, '.claude');
const transcriptFixtures = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'transcript',
  'test',
  'fixtures',
);

const SESSION_A = 'aaaaaaaa-1111-2222-3333-444444444444';
const SESSION_B = 'bbbbbbbb-1111-2222-3333-444444444444';
const PROJECT_DIR = '-Users-test-projects-alpha';

let server: DaemonServer;
let port: number;
let token: string;

function line(obj: object): string {
  return JSON.stringify(obj) + '\n';
}

beforeAll(async () => {
  const projectDir = join(claudeDir, 'projects', PROJECT_DIR);
  mkdirSync(projectDir, { recursive: true });

  // Session A: hand-built tiny conversation.
  writeFileSync(
    join(projectDir, `${SESSION_A}.jsonl`),
    line({ type: 'ai-title', aiTitle: 'Fix the widget', sessionId: SESSION_A }) +
      line({
        type: 'user',
        uuid: 'u1',
        parentUuid: null,
        sessionId: SESSION_A,
        cwd: '/Users/test/projects/alpha',
        gitBranch: 'main',
        timestamp: '2026-08-01T00:00:00.000Z',
        message: { role: 'user', content: 'fix the widget' },
      }) +
      line({
        type: 'assistant',
        uuid: 'a1',
        parentUuid: 'u1',
        sessionId: SESSION_A,
        cwd: '/Users/test/projects/alpha',
        timestamp: '2026-08-01T00:00:05.000Z',
        message: {
          role: 'assistant',
          model: 'claude-fable-5',
          content: [{ type: 'text', text: 'done' }],
          usage: { input_tokens: 5, cache_read_input_tokens: 100, output_tokens: 7 },
        },
      }),
  );

  // Session B: scrubbed real transcript for realistic shapes.
  cpSync(join(transcriptFixtures, 'forked.jsonl'), join(projectDir, `${SESSION_B}.jsonl`));

  const env: DaemonEnv = {
    claudeDir,
    claudeStateFile: join(fixtureRoot, '.claude.json'),
    stateDir: join(fixtureRoot, '.sessionplane'),
  };
  server = new DaemonServer(env);
  const info = await server.listen();
  port = info.port;
  token = info.token;
});

afterAll(async () => {
  await server.close();
  rmSync(fixtureRoot, { recursive: true, force: true });
});

interface Client {
  socket: WebSocket;
  call<T>(method: string, params?: unknown): Promise<T>;
  notifications: { method: string; params: Record<string, unknown> }[];
  close(): void;
}

async function connect(extraToken?: string): Promise<Client> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc?token=${extraToken ?? token}`);
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
    socket.once('unexpected-response', (_req, res) =>
      reject(new Error(`upgrade rejected: ${res.statusCode}`)),
    );
  });
  let nextId = 1;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  const notifications: Client['notifications'] = [];
  socket.on('message', (data) => {
    const message = JSON.parse(String(data)) as {
      id?: number;
      result?: unknown;
      error?: { code: number; message: string };
      method?: string;
      params?: Record<string, unknown>;
    };
    if (message.id !== undefined) {
      const waiter = pending.get(message.id);
      if (waiter) {
        pending.delete(message.id);
        if (message.error) waiter.reject(new Error(`${message.error.code}: ${message.error.message}`));
        else waiter.resolve(message.result);
      }
    } else if (message.method !== undefined) {
      notifications.push({ method: message.method, params: message.params ?? {} });
    }
  });
  return {
    socket,
    notifications,
    call<T>(method: string, params: unknown = {}): Promise<T> {
      const id = nextId++;
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      return new Promise<T>((resolve, reject) => {
        pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
        setTimeout(() => {
          if (pending.delete(id)) reject(new Error(`timeout waiting for ${method}`));
        }, 10_000);
      });
    },
    close: () => socket.close(),
  };
}

describe('DaemonServer', () => {
  it('rejects bad tokens at upgrade', async () => {
    await expect(connect('wrong-token')).rejects.toThrow(/401|unexpected|socket hang up/i);
  });

  it('serves daemon.status', async () => {
    const client = await connect();
    const status = await client.call<{ version: string; pid: number; authRequired?: boolean }>(
      'daemon.status',
    );
    expect(status.pid).toBe(process.pid);
    expect(status.authRequired).toBeUndefined();
    client.close();
  });

  it('reports authRequired from the CC daemon auth file', async () => {
    writeFileSync(
      join(claudeDir, 'daemon-auth-status.json'),
      JSON.stringify({ status: 'auth_required', since: Date.now() }),
    );
    const client = await connect();
    const status = await client.call<{ authRequired?: boolean }>('daemon.status');
    expect(status.authRequired).toBe(true);
    rmSync(join(claudeDir, 'daemon-auth-status.json'));
    client.close();
  });

  it('lists projects and sessions with real cwds and titles', async () => {
    const client = await connect();
    const projects = await client.call<{ rootPath: string }[]>('projects.list');
    expect(projects.length).toBeGreaterThan(0);

    const sessions = await client.call<Session[]>('sessions.list', {});
    const sessionA = sessions.find((s) => s.sessionId === SESSION_A);
    expect(sessionA).toBeDefined();
    expect(sessionA?.title).toBe('Fix the widget');
    expect(sessionA?.project.rootPath).toBe('/Users/test/projects/alpha');
    expect(sessionA?.contextUsage?.usedTokens).toBe(112);
    expect(sessionA?.status).toBe('done');
    client.close();
  });

  it('filters sessions by projectPath', async () => {
    const client = await connect();
    const sessions = await client.call<Session[]>('sessions.list', {
      projectPath: '/no/such/path',
    });
    expect(sessions).toEqual([]);
    client.close();
  });

  it('subscribe returns a snapshot and streams appended lines', async () => {
    const client = await connect();
    const snapshot = await client.call<{ items: ChatItem[]; session: Session }>(
      'sessions.subscribe',
      { sessionId: SESSION_A },
    );
    expect(snapshot.items.map((i) => i.kind)).toEqual(['user', 'assistant-text']);

    // Append a new assistant record to the transcript on disk.
    appendFileSync(
      join(claudeDir, 'projects', PROJECT_DIR, `${SESSION_A}.jsonl`),
      line({
        type: 'assistant',
        uuid: 'a2',
        parentUuid: 'a1',
        sessionId: SESSION_A,
        timestamp: '2026-08-01T00:00:10.000Z',
        message: {
          role: 'assistant',
          model: 'claude-fable-5',
          content: [{ type: 'text', text: 'and verified' }],
        },
      }),
    );

    await expectEventually(() =>
      client.notifications.some(
        (n) =>
          n.method === 'chat.append' &&
          (n.params['item'] as ChatItem | undefined)?.kind === 'assistant-text' &&
          ((n.params['item'] as ChatItem).kind === 'assistant-text'
            ? (n.params['item'] as { text: string }).text === 'and verified'
            : false),
      ),
    );
    client.close();
  });

  it('subscribe on an unknown session returns SessionNotFound', async () => {
    const client = await connect();
    await expect(
      client.call('sessions.subscribe', { sessionId: 'ffffffff-0000-0000-0000-000000000000' }),
    ).rejects.toThrow(/-32000/);
    client.close();
  });

  it('loads a snapshot of a large scrubbed transcript', async () => {
    const client = await connect();
    const snapshot = await client.call<{ items: ChatItem[] }>('sessions.subscribe', {
      sessionId: SESSION_B,
    });
    expect(snapshot.items.length).toBeGreaterThan(10);
    client.close();
  });

  it('lists and reads file-history backups for a session', async () => {
    const editedFile = '/Users/test/projects/alpha/src/widget.ts';
    const historyDir = join(claudeDir, 'file-history', SESSION_A);
    mkdirSync(historyDir, { recursive: true });
    const hash = backupHashForPath(editedFile);
    writeFileSync(join(historyDir, `${hash}@v1`), 'original contents\n');
    writeFileSync(join(historyDir, `${hash}@v2`), 'after first edit\n');
    // A backup of some other file must not leak into this file's versions.
    writeFileSync(join(historyDir, `${backupHashForPath('/other/file.ts')}@v1`), 'other\n');

    const client = await connect();
    const { versions } = await client.call<{ versions: { version: number; mtime: string }[] }>(
      'fileHistory.versions',
      { sessionId: SESSION_A, filePath: editedFile },
    );
    expect(versions.map((v) => v.version)).toEqual([1, 2]);

    const v1 = await client.call<{ content: string }>('fileHistory.read', {
      sessionId: SESSION_A,
      filePath: editedFile,
      version: 1,
    });
    expect(v1.content).toBe('original contents\n');

    await expect(
      client.call('fileHistory.read', { sessionId: SESSION_A, filePath: editedFile, version: 9 }),
    ).rejects.toThrow(/no file-history backup/);

    const empty = await client.call<{ versions: unknown[] }>('fileHistory.versions', {
      sessionId: SESSION_B,
      filePath: editedFile,
    });
    expect(empty.versions).toEqual([]);
    client.close();
  });
});

async function expectEventually(check: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  expect(check()).toBe(true);
}
