import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChatItem } from '@sessionplane/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { DaemonServer } from '../src/server.js';

const roots: string[] = [];
const servers: DaemonServer[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'sessionplane-message-')); roots.push(root);
  const server = new DaemonServer({ claudeDir: join(root, '.claude'), claudeStateFile: join(root, '.claude.json'), stateDir: join(root, '.sessionplane') }); servers.push(server);
  let listeners: { onAppend(item: ChatItem): void; onReplace(item: ChatItem): void }[] = [];
  let disposed = false;
  const feed = {
    async start() { return []; },
    subscribe(events: { onAppend(item: ChatItem): void; onReplace(item: ChatItem): void }) { listeners.push(events); return () => { listeners = listeners.filter((entry) => entry !== events); }; },
    get listenerCount() { return listeners.length; },
    dispose() { disposed = true; },
  };
  const runner = { kind: 'fixture', status: 'idle' as const, async start() {}, send(text: string) { for (const listener of listeners) listener.onAppend({ kind: 'user', id: 'accepted', text }); }, async interrupt() {}, async setPermissionMode() {}, respondPermission() { return false; }, async stop() {} };
  const state = server as any;
  state.runners.set('session-a', runner);
  state.lastPublished.set('session-a', { id: 'session-a', provider: 'claude', transcriptPath: join(root, 'session.jsonl') });
  state.feeds.set('session-a', feed);
  return { server, feed, emit: (item: ChatItem) => { for (const listener of listeners) listener.onAppend(item); }, disposed: () => disposed };
}

describe('server job-message feed lease', () => {
  it('keeps a no-UI feed alive through authoritative confirmation, then reaps it', async () => {
    const f = setup();
    const prepared = await (f.server as any).prepareJobSessionMessage('session-a', 'hello');
    expect(f.feed.listenerCount).toBe(1);
    await expect(prepared.dispatch()).resolves.toMatchObject({ sessionId: 'session-a', itemId: 'accepted' });
    expect(f.feed.listenerCount).toBe(0);
    expect(f.disposed()).toBe(true);
    expect((f.server as any).feeds.has('session-a')).toBe(false);
  });

  it('releases only its own lease and leaves a UI feed subscriber intact', async () => {
    const f = setup();
    const ui = f.feed.subscribe({ onAppend() {}, onReplace() {} });
    const prepared = await (f.server as any).prepareJobSessionMessage('session-a', 'hello');
    await prepared.dispatch();
    expect(f.feed.listenerCount).toBe(1);
    expect(f.disposed()).toBe(false);
    expect((f.server as any).feeds.has('session-a')).toBe(true);
    ui();
  });
});
