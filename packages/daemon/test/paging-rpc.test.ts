// Backward paging (sessions.loadEarlier) and the recent-activity history RPC.
// The tail-window snapshot path is forced with small SESSIONPLANE_ env overrides so
// a compact fixture exercises the same code as an 8 MiB transcript.

import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ChatItem, Session } from '@sessionplane/protocol';
import { loadSessionItems } from '@sessionplane/transcript';

import { DaemonServer } from '../src/server.js';
import type { DaemonEnv } from '../src/env.js';

/** Snapshot/page window size in lines; 7 puts the raw window start mid-turn. */
const WINDOW_LINES = 7;
const TURN_COUNT = 12;
/** Transcript lines per fixture turn: user prompt, assistant tool_use, tool_result. */
const LINES_PER_TURN = 3;

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-paging-'));
const claudeDir = join(fixtureRoot, '.claude');
const SESSION_ID = 'cccccccc-1111-2222-3333-444444444444';
const PROJECT_DIR = '-Users-test-projects-paging';
const transcriptPath = join(claudeDir, 'projects', PROJECT_DIR, `${SESSION_ID}.jsonl`);

/** Session whose second turn is longer than the page size (snap growth). */
const LONG_TURN_SESSION_ID = 'dddddddd-1111-2222-3333-444444444444';
const longTurnTranscriptPath = join(
  claudeDir,
  'projects',
  PROJECT_DIR,
  `${LONG_TURN_SESSION_ID}.jsonl`,
);
/** Tool pairs in the long turn; 1 + 2 * this in lines, well past WINDOW_LINES. */
const LONG_TURN_TOOL_PAIRS = 12;

/** Session with a single line larger than the injected window byte budget. */
const GIANT_LINE_SESSION_ID = 'eeeeeeee-1111-2222-3333-444444444444';
const giantLineTranscriptPath = join(
  claudeDir,
  'projects',
  PROJECT_DIR,
  `${GIANT_LINE_SESSION_ID}.jsonl`,
);
/**
 * Matches BLOCK_SIZE in transcript/src/jsonl-tail.ts; the backward scan aborts
 * at whole-block granularity, so the giant line must exceed one block.
 */
const SCAN_BLOCK_BYTES = 256 * 1024;
const GIANT_LINE_BYTES = 300_000;

/** Session used to prove non-ENOENT read failures surface as RPC errors. */
const UNREADABLE_SESSION_ID = 'ffffffff-1111-2222-3333-444444444445';
const unreadableTranscriptPath = join(
  claudeDir,
  'projects',
  PROJECT_DIR,
  `${UNREADABLE_SESSION_ID}.jsonl`,
);

let server: DaemonServer;
let port: number;
let token: string;

function line(obj: object): string {
  return JSON.stringify(obj) + '\n';
}

/** One complete turn: user prompt, assistant text + tool_use, tool_result. */
function turnLines(
  turn: number,
  parent: string | null,
  sessionId = SESSION_ID,
): { text: string; leafUuid: string } {
  const u = `u${turn}`;
  const a = `a${turn}`;
  const r = `r${turn}`;
  const text =
    line({
      type: 'user',
      uuid: u,
      parentUuid: parent,
      sessionId,
      cwd: '/Users/test/projects/paging',
      timestamp: `2026-08-01T00:${String(turn).padStart(2, '0')}:00.000Z`,
      message: { role: 'user', content: `prompt number ${turn}` },
    }) +
    line({
      type: 'assistant',
      uuid: a,
      parentUuid: u,
      sessionId,
      timestamp: `2026-08-01T00:${String(turn).padStart(2, '0')}:05.000Z`,
      message: {
        role: 'assistant',
        model: 'claude-fable-5',
        content: [
          { type: 'text', text: `working on ${turn}` },
          { type: 'tool_use', id: `tool${turn}`, name: 'Bash', input: { command: `echo ${turn}` } },
        ],
      },
    }) +
    line({
      type: 'user',
      uuid: r,
      parentUuid: a,
      sessionId,
      timestamp: `2026-08-01T00:${String(turn).padStart(2, '0')}:06.000Z`,
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: `tool${turn}`, content: `output ${turn}` }],
      },
    });
  return { text, leafUuid: r };
}

beforeAll(async () => {
  // Force the tail-window snapshot path for the small fixture.
  process.env['SESSIONPLANE_FULL_LOAD_LIMIT_BYTES'] = '1024';
  process.env['SESSIONPLANE_TAIL_SNAPSHOT_LINES'] = String(WINDOW_LINES);

  mkdirSync(join(claudeDir, 'projects', PROJECT_DIR), { recursive: true });
  let content = '';
  let parent: string | null = null;
  for (let turn = 1; turn <= TURN_COUNT; turn++) {
    const { text, leafUuid } = turnLines(turn, parent);
    content += text;
    parent = leafUuid;
  }
  writeFileSync(transcriptPath, content);
  expect(statSync(transcriptPath).size).toBeGreaterThan(1024);

  // Long-turn fixture: turn 1 normal, turn 2 a single turn of
  // 1 + 2 * LONG_TURN_TOOL_PAIRS lines (longer than any requested page),
  // turns 3 and 4 normal again.
  let longContent = '';
  {
    const turn1 = turnLines(1, null, LONG_TURN_SESSION_ID);
    longContent += turn1.text;
    let parentUuid: string = turn1.leafUuid;
    longContent += line({
      type: 'user',
      uuid: 'long-u',
      parentUuid,
      sessionId: LONG_TURN_SESSION_ID,
      cwd: '/Users/test/projects/paging',
      timestamp: '2026-08-01T01:00:00.000Z',
      message: { role: 'user', content: 'the long turn prompt' },
    });
    parentUuid = 'long-u';
    for (let pair = 1; pair <= LONG_TURN_TOOL_PAIRS; pair++) {
      const a = `long-a${pair}`;
      const r = `long-r${pair}`;
      longContent += line({
        type: 'assistant',
        uuid: a,
        parentUuid,
        sessionId: LONG_TURN_SESSION_ID,
        timestamp: `2026-08-01T01:01:${String(pair).padStart(2, '0')}.000Z`,
        message: {
          role: 'assistant',
          model: 'claude-fable-5',
          content: [
            { type: 'tool_use', id: `long-tool${pair}`, name: 'Bash', input: { command: `echo ${pair}` } },
          ],
        },
      });
      longContent += line({
        type: 'user',
        uuid: r,
        parentUuid: a,
        sessionId: LONG_TURN_SESSION_ID,
        timestamp: `2026-08-01T01:02:${String(pair).padStart(2, '0')}.000Z`,
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: `long-tool${pair}`, content: `pair ${pair}` }],
        },
      });
      parentUuid = r;
    }
    for (const turn of [3, 4]) {
      const t = turnLines(turn, parentUuid, LONG_TURN_SESSION_ID);
      longContent += t.text;
      parentUuid = t.leafUuid;
    }
  }
  writeFileSync(longTurnTranscriptPath, longContent);

  // Giant-line fixture: turn 1, then a single non-JSON line larger than one
  // scan block, then turns 2 and 3.
  {
    const turn1 = turnLines(1, null, GIANT_LINE_SESSION_ID);
    const turn2 = turnLines(2, turn1.leafUuid, GIANT_LINE_SESSION_ID);
    const turn3 = turnLines(3, turn2.leafUuid, GIANT_LINE_SESSION_ID);
    expect(GIANT_LINE_BYTES).toBeGreaterThan(SCAN_BLOCK_BYTES);
    writeFileSync(
      giantLineTranscriptPath,
      turn1.text + 'x'.repeat(GIANT_LINE_BYTES) + '\n' + turn2.text + turn3.text,
    );
  }

  // Ordinary small fixture whose permissions get dropped mid-test.
  writeFileSync(unreadableTranscriptPath, turnLines(1, null, UNREADABLE_SESSION_ID).text);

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
  delete process.env['SESSIONPLANE_FULL_LOAD_LIMIT_BYTES'];
  delete process.env['SESSIONPLANE_TAIL_SNAPSHOT_LINES'];
  await server.close();
  rmSync(fixtureRoot, { recursive: true, force: true });
});

interface Client {
  socket: WebSocket;
  call<T>(method: string, params?: unknown): Promise<T>;
  close(): void;
}

async function connect(): Promise<Client> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc?token=${token}`);
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  let nextId = 1;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  socket.on('message', (data) => {
    const message = JSON.parse(String(data)) as {
      id?: number;
      result?: unknown;
      error?: { code: number; message: string };
    };
    if (message.id === undefined) return;
    const waiter = pending.get(message.id);
    if (waiter === undefined) return;
    pending.delete(message.id);
    if (message.error) waiter.reject(new Error(`${message.error.code}: ${message.error.message}`));
    else waiter.resolve(message.result);
  });
  return {
    socket,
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

interface SubscribeResult {
  items: ChatItem[];
  session: Session;
  earlier?: { cursor: string };
}

interface EarlierResult {
  items: ChatItem[];
  earlier?: { cursor: string };
}

describe('sessions.loadEarlier', () => {
  it('subscribe returns a turn-aligned tail snapshot with an earlier cursor', async () => {
    const client = await connect();
    const snapshot = await client.call<SubscribeResult>('sessions.subscribe', {
      sessionId: SESSION_ID,
    });
    expect(snapshot.earlier).toBeDefined();
    expect(Number(snapshot.earlier?.cursor)).toBeGreaterThan(0);
    // Snapped forward past the raw window's leading tool_result: the snapshot
    // opens on a user prompt and every tool call in it has its result.
    expect(snapshot.items[0]?.kind).toBe('user');
    for (const item of snapshot.items) {
      if (item.kind === 'tool') expect(item.status).toBe('ok');
    }
    client.close();
  });

  it('pages walk to offset 0 and reassemble exactly the full-load item list', async () => {
    const client = await connect();
    const snapshot = await client.call<SubscribeResult>('sessions.subscribe', {
      sessionId: SESSION_ID,
    });
    expect(snapshot.earlier).toBeDefined();

    const pages: ChatItem[][] = [];
    let cursor = snapshot.earlier?.cursor;
    let guard = 0;
    while (cursor !== undefined) {
      expect(guard++).toBeLessThan(50);
      const page = await client.call<EarlierResult>('sessions.loadEarlier', {
        sessionId: SESSION_ID,
        cursor,
        lines: WINDOW_LINES,
      });
      expect(page.items.length).toBeGreaterThan(0);
      // Every page opens at a turn start.
      expect(page.items[0]?.kind).toBe('user');
      pages.push(page.items);
      cursor = page.earlier?.cursor;
    }

    const reassembled = [...pages.reverse().flat(), ...snapshot.items];
    const fullLoad = await loadSessionItems(transcriptPath);
    expect(reassembled).toEqual(fullLoad);
    expect(fullLoad.filter((i) => i.kind === 'user').length).toBe(TURN_COUNT);
    client.close();
  });

  it('rejects non-numeric and negative cursors with InvalidParams', async () => {
    const client = await connect();
    await expect(
      client.call('sessions.loadEarlier', { sessionId: SESSION_ID, cursor: 'abc' }),
    ).rejects.toThrow(/-32602/);
    await expect(
      client.call('sessions.loadEarlier', { sessionId: SESSION_ID, cursor: '-5' }),
    ).rejects.toThrow(/-32602/);
    client.close();
  });

  it('clamps a cursor past the file size instead of failing', async () => {
    const client = await connect();
    const size = statSync(transcriptPath).size;
    const page = await client.call<EarlierResult>('sessions.loadEarlier', {
      sessionId: SESSION_ID,
      cursor: String(size * 10),
      lines: WINDOW_LINES,
    });
    expect(page.items.length).toBeGreaterThan(0);
    client.close();
  });

  it('returns SessionNotFound for an unknown session', async () => {
    const client = await connect();
    await expect(
      client.call('sessions.loadEarlier', {
        sessionId: 'ffffffff-0000-0000-0000-000000000000',
        cursor: '100',
      }),
    ).rejects.toThrow(/-32000/);
    client.close();
  });

  it('window sizing sanity: the fixture produces more than one page', async () => {
    // TURN_COUNT turns of LINES_PER_TURN lines paged WINDOW_LINES at a time
    // must take several requests; guard against the fixture shrinking below
    // what the walk test exercises.
    expect(TURN_COUNT * LINES_PER_TURN).toBeGreaterThan(WINDOW_LINES * 2);
  });
});

describe('sessions.loadEarlier parameter validation', () => {
  it('rejects zero, negative, fractional, and oversized line counts', async () => {
    const client = await connect();
    for (const lines of [0, -3, 2.5, 1_000_000_000]) {
      await expect(
        client.call('sessions.loadEarlier', { sessionId: SESSION_ID, cursor: '100', lines }),
      ).rejects.toThrow(/-32602/);
    }
    client.close();
  });
});

describe('sessions.loadEarlier snap growth (turn longer than the page)', () => {
  it('grows the window until pages start at a turn start; reassembly matches full load', async () => {
    const client = await connect();
    const snapshot = await client.call<SubscribeResult>('sessions.subscribe', {
      sessionId: LONG_TURN_SESSION_ID,
    });
    expect(snapshot.earlier).toBeDefined();
    expect(snapshot.items[0]?.kind).toBe('user');

    const pages: ChatItem[][] = [];
    let cursor = snapshot.earlier?.cursor;
    let guard = 0;
    while (cursor !== undefined) {
      expect(guard++).toBeLessThan(50);
      const page = await client.call<EarlierResult>('sessions.loadEarlier', {
        sessionId: LONG_TURN_SESSION_ID,
        cursor,
        lines: WINDOW_LINES,
      });
      expect(page.items.length).toBeGreaterThan(0);
      // The long turn exceeds WINDOW_LINES, so this only holds if the daemon
      // grew the window until a turn start appeared.
      expect(page.items[0]?.kind).toBe('user');
      pages.push(page.items);
      cursor = page.earlier?.cursor;
    }

    const reassembled = [...pages.reverse().flat(), ...snapshot.items];
    const fullLoad = await loadSessionItems(longTurnTranscriptPath);
    expect(reassembled).toEqual(fullLoad);
    client.close();
  });
});

describe('sessions.loadEarlier oversized lines', () => {
  it('pages past a line larger than the window budget without dropping the cursor', async () => {
    // Shrink the scan budget to one block so the giant line overflows it.
    process.env['SESSIONPLANE_WINDOW_MAX_BYTES'] = String(SCAN_BLOCK_BYTES);
    const client = await connect();
    try {
      const snapshot = await client.call<SubscribeResult>('sessions.subscribe', {
        sessionId: GIANT_LINE_SESSION_ID,
      });
      expect(snapshot.earlier).toBeDefined();

      // First page back is the giant non-JSON line: it reduces to no items,
      // but the cursor must keep walking rather than silently ending.
      const giantPage = await client.call<EarlierResult>('sessions.loadEarlier', {
        sessionId: GIANT_LINE_SESSION_ID,
        cursor: snapshot.earlier!.cursor,
        lines: WINDOW_LINES,
      });
      expect(giantPage.items).toEqual([]);
      expect(giantPage.earlier).toBeDefined();

      // Content before the giant line stays reachable through that cursor.
      const firstPage = await client.call<EarlierResult>('sessions.loadEarlier', {
        sessionId: GIANT_LINE_SESSION_ID,
        cursor: giantPage.earlier!.cursor,
        lines: WINDOW_LINES,
      });
      const texts = firstPage.items.map((i) => (i.kind === 'user' ? i.text : ''));
      expect(texts).toContain('prompt number 1');
      expect(firstPage.earlier).toBeUndefined();
    } finally {
      delete process.env['SESSIONPLANE_WINDOW_MAX_BYTES'];
      client.close();
    }
  });
});

describe('sessions.loadEarlier read failures', () => {
  it('surfaces a non-ENOENT read error instead of returning an empty page', async () => {
    const client = await connect();
    // Populate the session list cache while the transcript is readable.
    const warm = await client.call<EarlierResult>('sessions.loadEarlier', {
      sessionId: UNREADABLE_SESSION_ID,
      cursor: String(statSync(unreadableTranscriptPath).size),
      lines: WINDOW_LINES,
    });
    expect(warm.items.length).toBeGreaterThan(0);

    chmodSync(unreadableTranscriptPath, 0o000);
    try {
      await expect(
        client.call('sessions.loadEarlier', {
          sessionId: UNREADABLE_SESSION_ID,
          cursor: String(statSync(unreadableTranscriptPath).size),
          lines: WINDOW_LINES,
        }),
      ).rejects.toThrow(/-32603/);
    } finally {
      chmodSync(unreadableTranscriptPath, 0o644);
      client.close();
    }
  });
});

describe('history.list', () => {
  const historyPath = join(claudeDir, 'history.jsonl');

  it('returns an empty list when history.jsonl is missing', async () => {
    const client = await connect();
    const { entries } = await client.call<{ entries: unknown[] }>('history.list', {});
    expect(entries).toEqual([]);
    client.close();
  });

  it('lists newest-first, dedupes by sessionId, skips entries without one', async () => {
    const rows =
      line({ display: 'old prompt in A', timestamp: 1000, project: '/p/a', sessionId: 'sess-a' }) +
      line({ display: 'no session id', timestamp: 2000, project: '/p/a' }) +
      'not json at all\n' +
      line({ display: 'prompt in B', timestamp: 3000, project: '/p/b', sessionId: 'sess-b' }) +
      line({ display: 'newer prompt in A', timestamp: 4000, project: '/p/a', sessionId: 'sess-a' });
    writeFileSync(historyPath, rows);

    const client = await connect();
    const { entries } = await client.call<{
      entries: { display: string; timestamp: string; project: string; sessionId?: string }[];
    }>('history.list', {});
    expect(entries.map((e) => e.display)).toEqual(['newer prompt in A', 'prompt in B']);
    expect(entries[0]?.sessionId).toBe('sess-a');
    expect(entries[0]?.timestamp).toBe(new Date(4000).toISOString());
    expect(entries[0]?.project).toBe('/p/a');
    client.close();
  });

  it('applies limit and project filters', async () => {
    const client = await connect();
    const limited = await client.call<{ entries: { display: string }[] }>('history.list', {
      limit: 1,
    });
    expect(limited.entries.map((e) => e.display)).toEqual(['newer prompt in A']);

    const filtered = await client.call<{ entries: { display: string }[] }>('history.list', {
      project: '/p/b',
    });
    expect(filtered.entries.map((e) => e.display)).toEqual(['prompt in B']);
    client.close();
  });
});
