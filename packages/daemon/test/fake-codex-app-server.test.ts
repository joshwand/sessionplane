import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CodexFeed } from '../src/codex-feed.js';
import { CodexAppServerTransport } from '../src/runners/codex-app-server.js';

const fixture = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-codex-app-server.mjs');
const roots: string[] = [];
const closers: Array<() => void> = [];
function root() { const value = mkdtempSync(join(tmpdir(), 'sessionplane-fake-codex-')); roots.push(value); return value; }
function transport(storage: string, notifications: string[] = []) {
  const value = new CodexAppServerTransport({ env: { SESSIONPLANE_FAKE_CODEX_ROOT: storage }, onNotification: ({ method }) => notifications.push(method) });
  closers.push(() => value.close());
  return value;
}
afterEach(() => {
  for (const close of closers.splice(0)) close();
  for (const value of roots.splice(0)) rmSync(value, { recursive: true, force: true });
});

describe('fake Codex app-server fixture', () => {
  const previousExecutable = process.env.SESSIONPLANE_CODEX_EXECUTABLE;
  beforeEach(() => { process.env.SESSIONPLANE_CODEX_EXECUTABLE = fixture; });
  afterEach(() => {
    if (previousExecutable === undefined) delete process.env.SESSIONPLANE_CODEX_EXECUTABLE;
    else process.env.SESSIONPLANE_CODEX_EXECUTABLE = previousExecutable;
  });

  it('is executable, persists authoritative user messages, and completes a resumed turn', async () => {
    expect(statSync(fixture).mode & 0o111).not.toBe(0);
    const storage = root();
    const notices: string[] = [];
    const first = transport(storage, notices);
    const resumedNotices: string[] = [];
    const second = transport(storage, resumedNotices);
    try {
      await first.connect();
      expect(await first.request('account/read', { refreshToken: false })).toMatchObject({ requiresOpenaiAuth: false });
      const started = await first.request('thread/start', { cwd: storage });
      const threadId = (started as any).thread.id as string;
      const turn = await first.request('turn/start', { threadId, input: [{ type: 'text', text: 'authoritative user text' }] }) as any;
      await vi.waitFor(() => expect(notices).toEqual(expect.arrayContaining(['turn/started', 'item/started'])));
      first.close();
      await second.connect();
      expect(await second.request('thread/resume', { threadId })).toMatchObject({ thread: { id: threadId, status: { type: 'active' } } });
      const page = await second.request('thread/items/list', { threadId, limit: 20, sortDirection: 'desc' }) as any;
      expect(page.data[0].item).toEqual(expect.objectContaining({ type: 'userMessage', content: [{ type: 'text', text: 'authoritative user text' }] }));
      mkdirSync(join(storage, 'complete'));
      writeFileSync(join(storage, 'complete', threadId), `${turn.turn.id}\n`);
      await vi.waitFor(() => expect(resumedNotices).toContain('turn/completed'));
      expect(await second.request('thread/read', { threadId })).toMatchObject({ thread: { status: { type: 'idle' } } });
      const nextTurn = await second.request('turn/start', { threadId, input: [{ type: 'text', text: 'next turn' }] }) as any;
      const signal = join(storage, 'complete', threadId);
      writeFileSync(signal, `${turn.turn.id}\n`);
      await vi.waitFor(() => expect(existsSync(signal)).toBe(false));
      expect(await second.request('thread/read', { threadId })).toMatchObject({ thread: { status: { type: 'active' } } });
      writeFileSync(signal, `${nextTurn.turn.id}\n`);
      await vi.waitFor(() => expect(resumedNotices.filter((method) => method === 'turn/completed')).toHaveLength(2));
      expect(await second.request('thread/read', { threadId })).toMatchObject({ thread: { status: { type: 'idle' } } });
      await expect(second.request('not/a/real/request', {})).rejects.toMatchObject({ code: -32601 });
      expect(JSON.parse(readFileSync(join(storage, 'threads.json'), 'utf8')).threads).toHaveLength(1);
    } finally { first.close(); second.close(); }
  });

  it('refreshes a feed already started by another app-server process', async () => {
    const storage = root();
    const catalog = transport(storage);
    const writer = transport(storage);
    let feed: CodexFeed | undefined;
    try {
    await catalog.connect();
    expect((await catalog.request('thread/list', { limit: 100 }) as any).data).toEqual([]);
    const threadId = ((await catalog.request('thread/start', { cwd: storage })) as any).thread.id as string;
    feed = new CodexFeed(threadId, { transportFactory: () => transport(storage) });
    closers.push(() => feed.dispose());
    expect(await feed.start()).toEqual([]);
    await writer.connect();
    await writer.request('turn/start', { threadId, input: [{ type: 'text', text: 'feed text' }] });
    await feed.refresh();
    const items = await feed.start();
    expect(items).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'user', text: 'feed text' })]));
    expect((await catalog.request('thread/list', { limit: 100 }) as any).data).toEqual(expect.arrayContaining([expect.objectContaining({ id: threadId })]));
    } finally { feed?.dispose(); writer.close(); catalog.close(); }
  });
});
