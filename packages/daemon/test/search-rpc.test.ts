// sessions.search over the full RPC path: the wire shape of a hit, the scope
// parameters, and what happens to a search a newer one replaces.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { RpcErrorCodes, type RpcRequestMap } from '@sessionplane/protocol';
import { mangleProjectPath } from '@sessionplane/transcript';

import { DaemonServer } from '../src/server.js';

const fixtureRoot = realpathSync(mkdtempSync(join(tmpdir(), 'sessionplane-search-rpc-')));
const CLAUDE_DIR = join(fixtureRoot, '.claude');

const ALPHA = join(fixtureRoot, 'alpha');
const BETA = join(fixtureRoot, 'beta');

const ALPHA_SESSION = 'aaaaaaaa-1111-2222-3333-444444444444';
const BETA_SESSION = 'bbbbbbbb-1111-2222-3333-444444444444';

/** Sessions written only to give a superseded search something to be busy with. */
const FILLER_SESSIONS = 60;

type SearchResult = RpcRequestMap['sessions.search']['result'];

function writeTranscript(sessionId: string, cwd: string, prompts: string[]): void {
  const dir = join(CLAUDE_DIR, 'projects', mangleProjectPath(cwd));
  mkdirSync(dir, { recursive: true });
  const lines = prompts.map((text, i) =>
    JSON.stringify({
      type: 'user',
      uuid: `${sessionId.slice(0, 8)}-u${i}`,
      parentUuid: null,
      sessionId,
      cwd,
      timestamp: `2026-08-0${(i % 9) + 1}T00:00:00.000Z`,
      message: { role: 'user', content: text },
    }),
  );
  writeFileSync(join(dir, `${sessionId}.jsonl`), lines.join('\n') + '\n');
}

let server: DaemonServer;
let port: number;
let token: string;

beforeAll(async () => {
  mkdirSync(CLAUDE_DIR, { recursive: true });

  writeTranscript(ALPHA_SESSION, ALPHA, [
    'wire the transcript search RPC into the daemon',
    'and keep the stats honest',
  ]);
  writeTranscript(BETA_SESSION, BETA, ['a beta session that also mentions transcript search']);

  for (let i = 0; i < FILLER_SESSIONS; i++) {
    const id = `cccccccc-1111-2222-3333-${i.toString(16).padStart(12, '0')}`;
    writeTranscript(id, join(fixtureRoot, `filler-${i}`), [
      // Long enough that enumerating and scanning them is not instantaneous.
      `filler session ${i} mentioning transcript search among other words `.repeat(200),
    ]);
  }

  server = new DaemonServer({
    claudeDir: CLAUDE_DIR,
    claudeStateFile: join(fixtureRoot, '.claude.json'),
    stateDir: join(fixtureRoot, '.sessionplane'),
  });
  const info = await server.listen();
  port = info.port;
  token = info.token;
});

afterAll(async () => {
  await server.close();
  rmSync(fixtureRoot, { recursive: true, force: true });
});

interface Client {
  close: () => void;
  call: <T>(method: string, params?: unknown) => Promise<T>;
  send: (method: string, params: unknown) => Promise<{ error?: { code: number }; result?: unknown }>;
}

async function connect(): Promise<Client> {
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
  const send = (
    method: string,
    params: unknown,
  ): Promise<{ result?: unknown; error?: { code: number; message: string } }> => {
    const id = nextId++;
    const reply = new Promise<{ result?: unknown; error?: { code: number; message: string } }>(
      (resolve) => pending.set(id, resolve),
    );
    socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    return reply;
  };
  return {
    close: () => socket.close(),
    send,
    async call<T>(method: string, params: unknown = {}): Promise<T> {
      const response = await send(method, params);
      if (response.error) throw new Error(`${response.error.code}: ${response.error.message}`);
      return response.result as T;
    },
  };
}

describe('sessions.search over RPC', () => {
  it('returns hits with the wire shape the protocol declares', async () => {
    const client = await connect();
    try {
      const result = await client.call<SearchResult>('sessions.search', {
        query: 'honest stats',
        scope: { projectPath: ALPHA },
      });
      expect(result.hits).toHaveLength(1);
      const hit = result.hits[0]!;
      expect(hit.sessionId).toBe(ALPHA_SESSION);
      expect(hit.projectPath).toBe(ALPHA);
      expect(hit.field).toBe('user');
      expect(hit.snippet).toContain('stats honest');
      expect(hit.ranges.length).toBeGreaterThan(0);
      expect(typeof hit.cursor).toBe('string');
      expect(hit.score).toBeGreaterThan(0);
      expect(result.stats.filesTotal).toBe(1);
      expect(result.stats.filesScanned).toBe(1);
      expect(result.stats.truncated).toBe(false);
    } finally {
      client.close();
    }
  });

  it('narrows by projectPath to the sessions of one cwd', async () => {
    const client = await connect();
    try {
      const beta = await client.call<SearchResult>('sessions.search', {
        query: 'transcript search',
        scope: { projectPath: BETA },
      });
      expect(beta.hits.map((h) => h.sessionId)).toEqual([BETA_SESSION]);
      expect(beta.stats.filesTotal).toBe(1);
    } finally {
      client.close();
    }
  });

  it('rejects invalid params rather than answering a question it was not asked', async () => {
    const client = await connect();
    try {
      const response = await client.send('sessions.search', {
        query: 'transcript',
        maxHits: 0,
      });
      expect(response.error?.code).toBe(RpcErrorCodes.InvalidParams);
    } finally {
      client.close();
    }
  });

  it('supersedes an in-flight search when the same connection starts another', async () => {
    const client = await connect();
    try {
      // Both frames go out before either reply comes back. The first search
      // yields on its first await, the second request's handler aborts it.
      const first = client.send('sessions.search', { query: 'transcript search' });
      const second = client.send('sessions.search', { query: 'filler session' });
      const [a, b] = await Promise.all([first, second]);

      expect(a.error?.code).toBe(RpcErrorCodes.SearchSuperseded);
      expect(b.error).toBeUndefined();
      expect((b.result as SearchResult).hits.length).toBeGreaterThan(0);
    } finally {
      client.close();
    }
  });

  it('leaves a search on another connection alone', async () => {
    const one = await connect();
    const two = await connect();
    try {
      const first = one.send('sessions.search', { query: 'transcript search' });
      const second = two.send('sessions.search', { query: 'filler session' });
      const [a, b] = await Promise.all([first, second]);
      expect(a.error).toBeUndefined();
      expect(b.error).toBeUndefined();
    } finally {
      one.close();
      two.close();
    }
  });
});
