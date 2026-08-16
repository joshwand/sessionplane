import { describe, expect, it } from 'vitest';

import { CodexFeed } from '../src/codex-feed.js';
import type { CodexAppServerTransport, CodexNotification } from '../src/runners/codex-app-server.js';

class FakeTransport {
  closed = false;
  reads: unknown[] = [];
  async connect(): Promise<void> {}
  async request(method: string): Promise<unknown> {
    if (method !== 'thread/read') throw new Error(`unexpected ${method}`);
    return this.reads.shift();
  }
  close(): void { this.closed = true; }
}

function thread(items: unknown[]): unknown {
  return { thread: { id: 'thread-1', turns: [{ startedAt: 100, items }] } };
}

function tick(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

describe('CodexFeed', () => {
  it('loads a snapshot then appends and replaces by stable item id', async () => {
    const transport = new FakeTransport();
    transport.reads.push(
      thread([{ type: 'agentMessage', id: 'answer', text: 'hel' }]),
      thread([
        { type: 'agentMessage', id: 'answer', text: 'hello' },
        { type: 'reasoning', id: 'reason', summary: ['thinking'] },
      ]),
    );
    let notify: ((notification: CodexNotification) => void) | undefined;
    const feed = new CodexFeed('thread-1', {
      transportFactory: (handler) => {
        notify = handler;
        return transport as unknown as CodexAppServerTransport;
      },
    });
    await expect(feed.start()).resolves.toMatchObject([{ id: 'answer', text: 'hel' }]);
    const appended: string[] = [];
    const replaced: string[] = [];
    feed.subscribe({ onAppend: (item) => appended.push(item.id), onReplace: (item) => replaced.push(item.id) });
    notify?.({ method: 'item/agentMessage/delta', params: { threadId: 'thread-1' } });
    await tick();
    expect(replaced).toEqual(['answer']);
    expect(appended).toEqual(['reason']);
    expect(feed.snapshotStartOffset).toBeUndefined();
  });

  it('ignores notifications for other threads and closes cleanly', async () => {
    const transport = new FakeTransport();
    transport.reads.push(thread([]));
    let notify: ((notification: CodexNotification) => void) | undefined;
    const feed = new CodexFeed('thread-1', {
      transportFactory: (handler) => {
        notify = handler;
        return transport as unknown as CodexAppServerTransport;
      },
    });
    await feed.start();
    notify?.({ method: 'turn/started', params: { threadId: 'other' } });
    await tick();
    expect(transport.reads).toHaveLength(0);
    feed.dispose();
    expect(transport.closed).toBe(true);
    expect(feed.listenerCount).toBe(0);
  });
});
