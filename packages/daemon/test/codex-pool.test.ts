import { describe, expect, it } from 'vitest';
import { CodexConnectionPool } from '../src/runners/codex-pool.js';
import type { CodexAppServerOptions, CodexAppServerTransport } from '../src/runners/codex-app-server.js';

describe('CodexConnectionPool', () => {
  function setup() {
    const children: { options: CodexAppServerOptions; connects: number; closes: number; responses: unknown[] }[] = [];
    const pool = new CodexConnectionPool({}, (options) => {
      const child = { options, connects: 0, closes: 0, responses: [] as unknown[] };
      children.push(child);
      let connected = false;
      return {
        connect: async () => { if (!connected) child.connects++; connected = true; },
        request: async (_method: string, params: { threadId?: string }) => ({ thread: { id: params.threadId ?? 'new' } }),
        respond: (id: unknown, result: unknown) => child.responses.push([id, result]),
        respondError: (id: unknown, code: unknown) => child.responses.push([id, code]),
        close: () => { child.closes++; },
      } as unknown as CodexAppServerTransport;
    });
    return { pool, children };
  }
  it('shares simultaneous leases, routes requests to owners, and preserves other sessions when one closes', async () => {
    const { pool, children } = setup();
    const received: string[] = [];
    const a = pool.lease({ onRequest: () => received.push('a') });
    const b = pool.lease({ onRequest: () => received.push('b') });
    await Promise.all([a.connect(), b.connect()]);
    await a.request('thread/resume', { threadId: 'a' });
    await b.request('thread/resume', { threadId: 'b' });
    expect(children).toHaveLength(1);
    expect(children[0]!.connects).toBe(1);
    children[0]!.options.onRequest!({ id: 1, method: 'approval', params: { threadId: 'b' } });
    expect(received).toEqual(['b']);
    a.close();
    expect(children[0]!.closes).toBe(0);
    await expect(b.request('thread/read', { threadId: 'b' })).resolves.toMatchObject({ thread: { id: 'b' } });
    pool.close();
    expect(children[0]!.closes).toBe(1);
  });
  it('isolates credentials and config while forwarding profile notifications to read feeds', async () => {
    const { pool, children } = setup();
    const seen: string[] = [];
    const feed = pool.lease({ onNotification: ({ method }) => seen.push(method) });
    const runner = pool.lease({ env: { API_KEY: 'profile-a' }, onRequest: () => {} });
    const other = pool.lease({ env: { API_KEY: 'profile-b' }, onRequest: () => {} });
    await Promise.all([feed.connect(), runner.connect(), other.connect()]);
    expect(children).toHaveLength(3);
    children[1]!.options.onNotification!({ method: 'item/started', params: { threadId: 'a' } });
    expect(seen).toEqual(['item/started']);
    feed.close();
    children[1]!.options.onNotification!({ method: 'item/completed' });
    expect(seen).toHaveLength(1);
    pool.close();
  });
  it('replaces a crashed connection for the next lease', async () => {
    const { pool, children } = setup();
    const first = pool.lease();
    await first.connect();
    children[0]!.options.onExit!(new Error('crash'));
    const next = pool.lease();
    await next.connect();
    expect(children).toHaveLength(2);
    pool.close();
  });
  it('keeps an existing feed subscribed after crash and retires the failed runner', async () => {
    const {pool, children} = setup();
    const seen: string[] = [];
    let staleNotifications = 0;
    let exits = 0;
    const feed = pool.lease({onNotification: ({method}) => seen.push(method)});
    const crashed = pool.lease({onRequest: () => {}, onNotification: () => staleNotifications++, onExit: () => exits++});
    await feed.connect(); await crashed.connect();
    await crashed.request('thread/resume', {threadId:'a'});
    children[0]!.options.onExit!(new Error('crash'));
    expect(exits).toBe(1);
    await expect(crashed.request('turn/start', {threadId:'a'})).rejects.toThrow('no longer active');
    const resumed = pool.lease({onRequest: () => {}});
    await resumed.connect();
    await resumed.request('thread/resume', {threadId:'a'});
    children[1]!.options.onNotification!({method:'item/started',params:{threadId:'a'}});
    expect(seen).toEqual(['item/started']);
    expect(staleNotifications).toBe(0);
    crashed.respond(1, {decision:'accept'});
    expect(children[1]!.responses).toEqual([]);
    // A late event from the old child cannot reach the retained listeners.
    children[0]!.options.onNotification!({method:'item/completed',params:{threadId:'a'}});
    expect(seen).toEqual(['item/started']);
    pool.close();
  });
  it('reconnects an existing read lease without restarting profile-owned runners', async () => {
    const {pool, children} = setup();
    const feed = pool.lease({onNotification: () => {}});
    const profile = pool.lease({env:{API_KEY:'isolated'},onRequest:()=>{}});
    await feed.connect(); await profile.connect();
    children[0]!.options.onExit!(new Error('crash'));
    await expect(feed.request('thread/read',{threadId:'a'})).resolves.toMatchObject({thread:{id:'a'}});
    expect(children).toHaveLength(3);
    expect(children[1]!.connects).toBe(1);
    expect(children[1]!.closes).toBe(0);
    pool.close();
    await expect(feed.request('thread/read',{threadId:'a'})).rejects.toThrow('pool is closed');
  });

});
