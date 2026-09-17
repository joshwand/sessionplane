import { describe, expect, it } from 'vitest';

import { CodexFeed } from '../src/codex-feed.js';
import { CodexRpcError, type CodexAppServerTransport, type CodexNotification } from '../src/runners/codex-app-server.js';

class FakeTransport {
  closed = false;
  reads: unknown[] = [];
  async connect(): Promise<void> {}
  async request(method: string): Promise<unknown> {
    if (method !== 'thread/items/list') throw new Error(`unexpected ${method}`);
    const result = this.reads.shift();
    if (result instanceof Error) throw result;
    return result;
  }
  close(): void { this.closed = true; }
}

function thread(items: unknown[]): unknown {
  return { data: items.map(item => ({ turnId: 'turn-1', item })).reverse(), nextCursor: null };
}

function tick(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

describe('CodexFeed', () => {
  it('renders the provider-authoritative compaction boundary from its item lifecycle', async () => {
    const transport = new FakeTransport();
    transport.reads.push(thread([]));
    let notify!: (notification: CodexNotification) => void;
    const feed = new CodexFeed('thread-1', {
      transportFactory: handler => { notify = handler; return transport as unknown as CodexAppServerTransport; },
    });
    await feed.start();
    const appended: unknown[] = [];
    feed.subscribe({ onAppend: item => appended.push(item), onReplace: () => {} });
    notify({ method: 'item/completed', params: { threadId: 'thread-1', item: {
      id: 'compaction', type: 'contextCompaction',
    } } });
    expect(appended).toContainEqual(expect.objectContaining({
      id: 'compaction', kind: 'system', subtype: 'contextCompaction', text: 'Conversation context compacted',
    }));
  });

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
    notify?.({ method: 'item/agentMessage/delta', params: { threadId: 'thread-1', itemId: 'answer', delta: 'lo' } });
    notify?.({ method: 'item/started', params: { threadId: 'thread-1', item: { type: 'reasoning', id: 'reason', summary: ['thinking'] } } });
    await tick();
    expect(replaced).toEqual(['answer']);
    expect(appended).toEqual(['reason']);
    expect(transport.reads).toHaveLength(1); // No read is consumed by deltas.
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

  it('loads a fresh unpersisted thread as empty and refreshes after its first turn', async () => {
    const transport = new FakeTransport();
    transport.reads.push(
      new CodexRpcError(-32600, 'thread not loaded: thread-1'),
      thread([{ type: 'agentMessage', id: 'answer', text: 'hello' }]),
    );
    const feed = new CodexFeed('thread-1', {
      allowUnpersistedThread: true,
      transportFactory: () => transport as unknown as CodexAppServerTransport,
    });

    await expect(feed.start()).resolves.toEqual([]);
    expect(transport.closed).toBe(false);
    const appended: string[] = [];
    feed.subscribe({ onAppend: (item) => appended.push(item.id), onReplace: () => {} });

    await feed.refresh();
    expect(appended).toEqual(['answer']);
    expect(transport.closed).toBe(false);
  });

  it('streams tools, indexed reasoning, plans and completed replacements without reads', async () => {
    const transport = new FakeTransport();
    transport.reads.push(thread([]));
    let notify!: (notification: CodexNotification) => void;
    const feed = new CodexFeed('thread-1', { transportFactory: handler => {
      notify = handler; return transport as unknown as CodexAppServerTransport;
    } });
    await feed.start();
    const latest = new Map<string, unknown>();
    feed.subscribe({ onAppend: item => latest.set(item.id, item), onReplace: item => latest.set(item.id, item) });
    for (const [method, itemId, delta, index] of [
      ['item/commandExecution/outputDelta', 'cmd', 'hello'],
      ['item/commandExecution/outputDelta', 'cmd', ' world'],
      ['item/fileChange/outputDelta', 'patch', 'applying'],
      ['item/reasoning/summaryTextDelta', 'reason', 'first', 0],
      ['item/reasoning/summaryTextDelta', 'reason', 'second', 1],
      ['item/plan/delta', 'plan', 'step one'],
    ]) notify({ method: method as string, params: { threadId: 'thread-1', itemId, delta, summaryIndex: index } });
    expect(latest.get('cmd')).toMatchObject({ kind: 'tool', status: 'pending', result: { text: 'hello world' } });
    expect(latest.get('patch')).toMatchObject({ result: { text: 'applying' } });
    expect(latest.get('reason')).toMatchObject({ text: 'first\nsecond' });
    expect(latest.get('plan')).toMatchObject({ text: 'step one' });
    notify({ method: 'item/completed', params: { threadId: 'thread-1', item: {
      id: 'cmd', type: 'commandExecution', status: 'completed', aggregatedOutput: 'done',
    } } });
    expect(latest.get('cmd')).toMatchObject({ status: 'ok', result: { text: 'done' } });
    notify({ method: 'item/started', params: { item: { id: 'malformed', type: 'agentMessage', text: { toString: 42 } } } });
    expect(() => notify({ method: 'item/agentMessage/delta', params: { itemId: 'malformed', delta: 'safe' } })).not.toThrow();
    expect(latest.get('malformed')).toMatchObject({ text: 'safe' });
    notify({ method: 'configWarning', params: { summary: 'Unsupported configuration field' } });
    expect([...latest.values()]).toContainEqual(expect.objectContaining({ kind: 'system', text: expect.stringContaining('Unsupported configuration field') }));
    expect(transport.reads).toHaveLength(0);
  });

  it('keeps notice messages readable, includes details, and preserves errors without crossing thread boundaries', async () => {
    const transport = new FakeTransport();
    transport.reads.push(thread([]));
    let notify!: (notification: CodexNotification) => void;
    const feed = new CodexFeed('thread-1', {
      transportFactory: (handler) => { notify = handler; return transport as unknown as CodexAppServerTransport; },
    });
    await feed.start();
    const appended: unknown[] = [];
    feed.subscribe({ onAppend: (item) => appended.push(item), onReplace: () => {} });
    notify({ method: 'deprecationNotice', params: { threadId: 'thread-1', summary: 'Full-history hydration is deprecated.', details: 'Set excludeTurns:true.' } });
    notify({ method: 'error', params: { threadId: 'other', error: { message: 'Another session error' } } });
    notify({ method: 'error', params: { threadId: 'thread-1', error: { message: 'Connection failed' } } });
    notify({ method: 'warning', params: { unexpectedDiagnostic: 42 } });
    expect(appended).toHaveLength(3);
    expect(appended[0]).toMatchObject({ kind: 'system', subtype: 'Codex deprecation notice', text: 'Full-history hydration is deprecated.\n\nSet excludeTurns:true.' });
    expect(appended[1]).toMatchObject({ kind: 'system', subtype: 'Codex error', text: 'Connection failed' });
    expect(appended[2]).toMatchObject({ kind: 'system', subtype: 'Codex warning', text: expect.stringContaining('unexpectedDiagnostic') });
    feed.dispose();
  });

  it('exposes backward cursors and does not mutate live items while paging', async () => {
    const transport = new FakeTransport();
    transport.reads.push({ data: [{ item: { type: 'agentMessage', id: 'new', text: 'new' } }], nextCursor: 'older' },
      { data: [{ item: { type: 'userMessage', id: 'old', content: [] } }], nextCursor: null });
    const feed = new CodexFeed('thread-1', { transportFactory: () => transport as unknown as CodexAppServerTransport });
    await feed.start();
    expect(feed.snapshotEarlierCursor).toBe('older');
    expect(await feed.loadEarlier('older')).toMatchObject({ items: [{ id: 'old' }] });
    expect(await feed.start()).toMatchObject([{ id: 'new' }]);
  });

  it('does not hide a generic invalid request as empty history', async () => {
    const transport = new FakeTransport();
    transport.reads.push(new CodexRpcError(-32600, 'invalid request'));
    const feed = new CodexFeed('thread-1', { transportFactory: () => transport as unknown as CodexAppServerTransport });
    await expect(feed.start()).rejects.toThrow('invalid request');
  });

  it('hydrates a known fresh thread whose backend cannot list turns yet', async () => {
    const calls: unknown[] = [];
    let persisted = false;
    const transport = {
      async connect() {}, close() {},
      async request(method: string, params: Record<string, unknown>) {
        calls.push({ method, params });
        if (method === 'thread/items/list') {
          if (persisted) return thread([{ type: 'agentMessage', id: 'answer', text: 'first turn' }]);
          throw new CodexRpcError(-32601, 'thread/items/list is not supported yet');
        }
        if (params['includeTurns'] === true) throw new CodexRpcError(-32601, 'list_turns is not supported yet');
        return { thread: { id: 'thread-1', turns: [] } };
      },
    };
    const feed = new CodexFeed('thread-1', { allowUnpersistedThread: true,
      transportFactory: () => transport as unknown as CodexAppServerTransport });
    await expect(feed.start()).resolves.toEqual([]);
    expect(calls).toEqual([
      { method: 'thread/items/list', params: { threadId: 'thread-1', limit: 200, sortDirection: 'desc' } },
      { method: 'thread/read', params: { threadId: 'thread-1', includeTurns: true } },
      { method: 'thread/read', params: { threadId: 'thread-1', includeTurns: false } },
    ]);
    persisted = true;
    const appended: unknown[] = [];
    feed.subscribe({ onAppend: item => appended.push(item), onReplace() {} });
    await feed.refresh();
    expect(appended).toMatchObject([{ id: 'answer', text: 'first turn' }]);
  });

  it.each([false, true])('does not hide unavailable history without confirmed fresh identity (fresh=%s)', async fresh => {
    const transport = { async connect() {}, close() {}, async request(method: string, params: Record<string, unknown>) {
      if (method === 'thread/read' && params['includeTurns'] === false) return { thread: { id: 'wrong', turns: [] } };
      throw new CodexRpcError(-32601, 'unsupported');
    } };
    const feed = new CodexFeed('thread-1', { allowUnpersistedThread: fresh,
      transportFactory: () => transport as unknown as CodexAppServerTransport });
    await expect(feed.start()).rejects.toThrow('unsupported');
  });

  it('shares pending hydration and places live arrivals after historical items', async () => {
    let resolveRead!: (value: unknown) => void;
    let notify!: (notification: CodexNotification) => void;
    let reads = 0;
    const requestedParams: unknown[] = [];
    const transport = { async connect() {}, close() {}, request(_method: string, params: unknown) {
      reads++; requestedParams.push(params);
      return new Promise(resolve => { resolveRead = resolve; });
    } };
    const feed = new CodexFeed('thread-1', { initialPageSize: 2, transportFactory: handler => {
      notify = handler; return transport as unknown as CodexAppServerTransport;
    } });
    const first = feed.start();
    const second = feed.start();
    expect(second).toBe(first);
    await tick();
    notify({ method: 'item/started', params: { threadId: 'thread-1', item: { type: 'agentMessage', id: 'live', text: 'new' } } });
    resolveRead(thread([{ type: 'userMessage', id: 'history', content: [] }]));
    expect((await first).map(item => item.id)).toEqual(['history', 'live']);
    expect(await second).toBe(await first);
    expect(reads).toBe(1);
    expect(requestedParams).toEqual([{ threadId: 'thread-1', sortDirection: 'desc', limit: 2 }]);
  });

  it('retries hydration after a failed shared start', async () => {
    const transport = new FakeTransport();
    transport.reads.push(new CodexRpcError(-32000, 'temporary failure'), thread([]));
    const feed = new CodexFeed('thread-1', { transportFactory: () => transport as unknown as CodexAppServerTransport });
    const first = feed.start();
    const second = feed.start();
    await expect(first).rejects.toThrow('temporary failure');
    await expect(second).rejects.toThrow('temporary failure');
    await expect(feed.start()).resolves.toEqual([]);
  });

  it('still rejects unrelated thread/read failures', async () => {
    const transport = new FakeTransport();
    transport.reads.push(new Error('Codex RPC -32000: database unavailable'));
    const feed = new CodexFeed('thread-1', {
      transportFactory: () => transport as unknown as CodexAppServerTransport,
    });

    await expect(feed.start()).rejects.toThrow('database unavailable');
    expect(transport.closed).toBe(true);
  });

  it('hydrates a bounded child preview, preserves its summary, and applies child live updates', async () => {
    let notify!: (notification: CodexNotification) => void;
    const requests: Array<{ method: string; params: Record<string, unknown> }> = [];
    const transport = {
      async connect() {}, close() {},
      async request(method: string, params: Record<string, unknown>) {
        requests.push({ method, params });
        if (method === 'thread/items/list' && params['threadId'] === 'parent') return thread([
          { type: 'subAgentActivity', id: 'activity', agentThreadId: 'child', agentPath: '/root/task48', kind: 'started' },
        ]);
        if (method === 'thread/items/list' && params['threadId'] === 'child') return {
          data: [
            { item: { type: 'commandExecution', id: 'command', command: 'rg TODO', status: 'completed', aggregatedOutput: 'one match' } },
            { item: { type: 'agentMessage', id: 'answer', text: 'I found the relevant code.' } },
          ],
          nextCursor: 'older-child',
        };
        if (method === 'thread/read') return { thread: { id: 'child', name: 'Inspect Codex cards', agentRole: 'reviewer', model: 'gpt-5.6', createdAt: 1_700_000_000 } };
        throw new Error(`unexpected ${method}`);
      },
    };
    const feed = new CodexFeed('parent', { transportFactory: handler => {
      notify = handler; return transport as unknown as CodexAppServerTransport;
    } });
    await feed.start();
    const replacements: ChatItem[] = [];
    feed.subscribe({ onAppend() {}, onReplace: item => replacements.push(item) });
    await tick(); await tick();
    const hydrated = replacements.find(item => item.id === 'activity');
    expect(hydrated).toMatchObject({
      kind: 'subagent', description: 'Inspect Codex cards', agentType: 'reviewer', model: 'gpt-5.6',
      summary: { stepCount: 1, toolNames: ['commandExecution'] },
    });
    expect((hydrated as Extract<ChatItem, { kind: 'subagent' }>).items).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'system', subtype: 'transcript-truncated' }),
      expect.objectContaining({ id: 'answer', text: 'I found the relevant code.' }),
      expect.objectContaining({ id: 'command', name: 'commandExecution' }),
    ]));
    notify({ method: 'item/agentMessage/delta', params: { threadId: 'child', itemId: 'answer', delta: ' Live.' } });
    expect(replacements.at(-1)).toMatchObject({ id: 'activity', items: expect.arrayContaining([
      expect.objectContaining({ id: 'answer', text: 'I found the relevant code. Live.' }),
    ]) });
    notify({ method: 'item/agentMessage/delta', params: { threadId: 'child', itemId: 'answer', delta: ' Still streaming.' } });
    expect(replacements.at(-1)).toMatchObject({ id: 'activity', items: expect.arrayContaining([
      expect.objectContaining({ id: 'answer', text: 'I found the relevant code. Live. Still streaming.' }),
    ]) });
    expect(requests.filter(request => request.params['threadId'] === 'child' && request.method === 'thread/items/list')).toHaveLength(1);
    notify({ method: 'turn/completed', params: { threadId: 'child', turn: { status: 'completed' } } });
    expect(replacements.at(-1)).toMatchObject({ id: 'activity', status: 'ok' });
    notify({ method: 'turn/started', params: { threadId: 'child' } });
    notify({ method: 'item/agentMessage/delta', params: { threadId: 'child', itemId: 'answer', delta: ' Next turn.' } });
    expect(replacements.at(-1)).toMatchObject({ id: 'activity', status: 'pending', items: expect.arrayContaining([
      expect.objectContaining({ id: 'answer', text: 'I found the relevant code. Live. Still streaming. Next turn.' }),
    ]) });
  });

  it('keeps a completed cold activity completed when its child has no runtime lifecycle event', async () => {
    let notify!: (notification: CodexNotification) => void;
    const transport = { async connect() {}, close() {}, async request(method: string, params: Record<string, unknown>) {
      if (method === 'thread/items/list' && params['threadId'] === 'parent') return thread([{ type: 'subAgentActivity', id: 'activity', agentThreadId: 'child', agentPath: '/root/task', kind: 'completed' }]);
      if (method === 'thread/items/list') return thread([{ type: 'agentMessage', id: 'answer', text: 'done' }]);
      return { thread: { id: 'child' } };
    } };
    const feed = new CodexFeed('parent', { transportFactory: handler => { notify = handler; return transport as unknown as CodexAppServerTransport; } });
    await feed.start();
    const replaced: ChatItem[] = [];
    feed.subscribe({ onAppend() {}, onReplace: item => replaced.push(item) });
    await tick(); await tick();
    expect(replaced.at(-1)).toMatchObject({ id: 'activity', status: 'ok' });
    expect(notify).toBeTypeOf('function');
  });

  it('keeps only the concurrently changed child item over a delayed hydration snapshot', async () => {
    let notify!: (notification: CodexNotification) => void;
    let resolveChild!: (value: unknown) => void;
    const transport = { async connect() {}, close() {}, request(method: string, params: Record<string, unknown>) {
      if (method === 'thread/items/list' && params['threadId'] === 'parent') return Promise.resolve(thread([{ type: 'subAgentActivity', id: 'activity', agentThreadId: 'child', agentPath: '/root/task', kind: 'started' }]));
      if (method === 'thread/items/list') return new Promise(resolve => { resolveChild = resolve; });
      return Promise.resolve({ thread: { id: 'child' } });
    } };
    const feed = new CodexFeed('parent', { transportFactory: handler => { notify = handler; return transport as unknown as CodexAppServerTransport; } });
    await feed.start();
    const replaced: ChatItem[] = [];
    feed.subscribe({ onAppend() {}, onReplace: item => replaced.push(item) });
    notify({ method: 'item/agentMessage/delta', params: { threadId: 'child', itemId: 'b', delta: 'live' } });
    resolveChild({ data: [{ item: { type: 'agentMessage', id: 'b', text: 'stale' } }, { item: { type: 'commandExecution', id: 'a', command: 'x', status: 'completed' } }] });
    await tick(); await tick();
    notify({ method: 'item/agentMessage/delta', params: { threadId: 'child', itemId: 'b', delta: ' again' } });
    expect(replaced.at(-1)).toMatchObject({ items: expect.arrayContaining([
      expect.objectContaining({ id: 'a', status: 'ok' }), expect.objectContaining({ id: 'b', text: 'live again' }),
    ]) });
  });

  it('publishes a later child replacement for a hydrated backward-page card', async () => {
    let notify!: (notification: CodexNotification) => void;
    const transport = { async connect() {}, close() {}, async request(method: string, params: Record<string, unknown>) {
      if (method === 'thread/items/list' && params['threadId'] === 'parent' && params['cursor'] === undefined) return thread([]);
      if (method === 'thread/items/list' && params['threadId'] === 'parent') return thread([{ type: 'subAgentActivity', id: 'old-activity', agentThreadId: 'child', agentPath: '/root/task', kind: 'started' }]);
      if (method === 'thread/items/list') return thread([{ type: 'agentMessage', id: 'answer', text: 'first' }]);
      return { thread: { id: 'child' } };
    } };
    const feed = new CodexFeed('parent', { transportFactory: handler => { notify = handler; return transport as unknown as CodexAppServerTransport; } });
    await feed.start();
    const replaced: ChatItem[] = [];
    feed.subscribe({ onAppend() {}, onReplace: item => replaced.push(item) });
    await feed.loadEarlier('older');
    notify({ method: 'item/agentMessage/delta', params: { threadId: 'child', itemId: 'answer', delta: ' later' } });
    expect(replaced.at(-1)).toMatchObject({ id: 'old-activity', items: expect.arrayContaining([expect.objectContaining({ text: 'first later' })]) });
  });

  it('settles queued child-page waiters when disposed', async () => {
    const transport = { async connect() {}, close() {}, request(method: string, params: Record<string, unknown>) {
      if (method === 'thread/items/list' && params['threadId'] === 'parent') return Promise.resolve(thread([]));
      return new Promise<unknown>(() => {});
    } };
    const feed = new CodexFeed('parent', { transportFactory: () => transport as unknown as CodexAppServerTransport });
    await feed.start();
    const pending = feed.hydrateNested([{ kind: 'subagent', id: 'activity', agentId: 'child', agentType: 'Codex', description: 'task', status: 'pending', items: [] }]);
    feed.dispose();
    await expect(pending).resolves.toEqual(expect.any(Array));
  });
});
