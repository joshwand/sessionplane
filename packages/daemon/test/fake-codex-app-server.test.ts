import { chmodSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CodexFeed } from '../src/codex-feed.js';
import { CodexAppServerTransport } from '../src/runners/codex-app-server.js';

const fixture = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-codex-app-server.mjs');
const roots: string[] = [];
function root() { const value = mkdtempSync(join(tmpdir(), 'vsagent-fake-codex-')); roots.push(value); return value; }
function transport(storage: string, notifications: string[] = []) {
  return new CodexAppServerTransport({ env: { VSAGENT_FAKE_CODEX_ROOT: storage }, onNotification: ({ method }) => notifications.push(method) });
}
afterEach(() => { for (const value of roots.splice(0)) rmSync(value, { recursive: true, force: true }); });

describe('fake Codex app-server fixture', () => {
  const previousExecutable = process.env.VSAGENT_CODEX_EXECUTABLE;
  beforeEach(() => { process.env.VSAGENT_CODEX_EXECUTABLE = fixture; });
  afterEach(() => {
    if (previousExecutable === undefined) delete process.env.VSAGENT_CODEX_EXECUTABLE;
    else process.env.VSAGENT_CODEX_EXECUTABLE = previousExecutable;
  });

  it('is executable, persists authoritative user messages, and completes a resumed turn', async () => {
    chmodSync(fixture, 0o755);
    const storage = root();
    const notices: string[] = [];
    const first = transport(storage, notices); await first.connect();
    expect(await first.request('account/read', { refreshToken: false })).toMatchObject({ requiresOpenaiAuth: false });
    const started = await first.request('thread/start', { cwd: storage });
    const threadId = (started as any).thread.id as string;
    const turn = await first.request('turn/start', { threadId, input: [{ type: 'text', text: 'authoritative user text' }] }) as any;
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    expect(notices).toEqual(expect.arrayContaining(['turn/started', 'item/started']));
    first.close();

    const second = transport(storage); await second.connect();
    expect(await second.request('thread/resume', { threadId })).toMatchObject({ thread: { id: threadId, status: { type: 'active' } } });
    const page = await second.request('thread/items/list', { threadId, limit: 20, sortDirection: 'desc' }) as any;
    expect(page.data[0].item).toEqual(expect.objectContaining({ type: 'userMessage', content: [{ type: 'text', text: 'authoritative user text' }] }));
    await second.request('fake/completeTurn', { threadId, turnId: turn.turn.id });
    expect(await second.request('thread/read', { threadId })).toMatchObject({ thread: { status: { type: 'idle' } } });
    await expect(second.request('not/a/real/request', {})).rejects.toMatchObject({ code: -32601 });
    second.close();
    expect(JSON.parse(readFileSync(join(storage, 'threads.json'), 'utf8')).threads).toHaveLength(1);
  });

  it('works through the actual transport and feed request shapes', async () => {
    const storage = root();
    const writer = transport(storage); await writer.connect();
    const threadId = ((await writer.request('thread/start', { cwd: storage })) as any).thread.id as string;
    await writer.request('turn/start', { threadId, input: [{ type: 'text', text: 'feed text' }] });
    await writer.request('fake/completeTurn', { threadId }); writer.close();
    const feed = new CodexFeed(threadId, { transportFactory: () => transport(storage) });
    const items = await feed.start();
    expect(items).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'user', text: 'feed text' })]));
    feed.dispose();
  });
});
