import { describe, expect, it, vi } from 'vitest';

import { CodexCatalog, codexThreadToSession } from '../src/codex-catalog.js';
import { CODEX_NOT_INSTALLED_MESSAGE, type CodexAppServerTransport } from '../src/runners/codex-app-server.js';

class FakeTransport {
  connected = false;
  closed = false;
  readonly requests: { method: string; params: unknown }[] = [];
  constructor(private readonly reply: (method: string, params: unknown) => unknown) {}
  async connect(): Promise<void> { this.connected = true; }
  async request(method: string, params?: unknown): Promise<unknown> {
    this.requests.push({ method, params });
    return this.reply(method, params);
  }
  close(): void { this.closed = true; }
}

describe('CodexCatalog', () => {
  it('normalizes thread metadata', () => {
    expect(codexThreadToSession({
      id: 'thread-1', cwd: '/repo/app', preview: 'Fix the tests\nmore',
      path: '/codex/rollout.jsonl', createdAt: 10, updatedAt: 20,
      turns: [{ items: [{ type: 'userMessage' }, { type: 'agentMessage' }] }],
    })).toMatchObject({
      sessionId: 'thread-1', provider: 'codex',
      project: { rootPath: '/repo/app', name: 'app' }, title: 'Fix the tests',
      lastActivityAt: '1970-01-01T00:00:20.000Z', transcriptPath: '/codex/rollout.jsonl',
      turnCount: 1, assistantTurnCount: 1,
    });
  });

  it('prefers the persisted provider name over the preview title', () => {
    expect(codexThreadToSession({
      id: 'thread-1', cwd: '/repo/app', name: 'Renamed thread', preview: 'Original first prompt', updatedAt: 20,
    })).toMatchObject({ title: 'Renamed thread' });
  });

  function thread(status: unknown): unknown {
    return { id: 't', cwd: '/repo', preview: 'p', updatedAt: 1, status };
  }

  it('maps a notLoaded thread to done/cold, like a cold Claude session', () => {
    expect(codexThreadToSession(thread({ type: 'notLoaded' }))).toMatchObject({
      status: 'done', liveness: 'cold',
    });
  });

  it('maps an idle thread to idle/observed: the app-server holds it live, waiting for a prompt', () => {
    expect(codexThreadToSession(thread({ type: 'idle' }))).toMatchObject({
      status: 'idle', liveness: 'observed',
    });
  });

  it('maps a systemError thread to error/cold', () => {
    expect(codexThreadToSession(thread({ type: 'systemError' }))).toMatchObject({
      status: 'error', liveness: 'cold',
    });
  });

  it('maps an active thread with no flags to running/observed', () => {
    expect(codexThreadToSession(thread({ type: 'active', activeFlags: [] }))).toMatchObject({
      status: 'running', liveness: 'observed',
    });
  });

  it('maps an active thread waiting on approval to needs-input/observed', () => {
    expect(codexThreadToSession(thread({ type: 'active', activeFlags: ['waitingOnApproval'] }))).toMatchObject({
      status: 'needs-input', liveness: 'observed',
    });
  });

  it('maps an active thread waiting on user input to needs-input/observed', () => {
    expect(codexThreadToSession(thread({ type: 'active', activeFlags: ['waitingOnUserInput'] }))).toMatchObject({
      status: 'needs-input', liveness: 'observed',
    });
  });

  it('falls back to done/cold for an unrecognised status rather than throwing', () => {
    expect(codexThreadToSession(thread({ type: 'somethingNew' }))).toMatchObject({
      status: 'done', liveness: 'cold',
    });
    expect(codexThreadToSession(thread(undefined))).toMatchObject({
      status: 'done', liveness: 'cold',
    });
  });

  it('paginates, filters by project, sorts, and retains the connection until disposal', async () => {
    const transport = new FakeTransport((_method, params) => {
      const cursor = (params as { cursor?: string }).cursor;
      return cursor === undefined
        ? { data: [{ id: 'a', cwd: '/one', preview: 'A', updatedAt: 1 }], nextCursor: 'page-2' }
        : { data: [
            { id: 'b', cwd: '/one', preview: 'B', updatedAt: 3 },
            { id: 'c', cwd: '/two', preview: 'C', updatedAt: 4 },
          ] };
    });
    const catalog = new CodexCatalog({
      transportFactory: () => transport as unknown as CodexAppServerTransport,
    });
    const sessions = await catalog.listSessions('/one');
    expect(sessions.map((session) => session.sessionId)).toEqual(['b', 'a']);
    expect(transport.requests).toHaveLength(2);
    expect(transport.closed).toBe(false);
    catalog.close();
    expect(transport.closed).toBe(true);
  });

  it('reads and starts threads using the same persistent connection', async () => {
    const transports: FakeTransport[] = [];
    const factory = (): CodexAppServerTransport => {
      const transport = new FakeTransport((method) => method === 'thread/read'
        ? { thread: { id: 'found', cwd: '/repo', preview: 'Found', updatedAt: 2 } }
        : { thread: { id: 'new', cwd: '/repo', preview: '', updatedAt: 3 } });
      transports.push(transport);
      return transport as unknown as CodexAppServerTransport;
    };
    const catalog = new CodexCatalog({ transportFactory: factory });
    await expect(catalog.findSession('found')).resolves.toMatchObject({ sessionId: 'found' });
    await expect(catalog.createSession({ cwd: '/repo', model: 'gpt-5' })).resolves.toMatchObject({ sessionId: 'new' });
    expect(transports[0]!.requests[0]).toEqual({ method: 'thread/read', params: { threadId: 'found', includeTurns: false } });
    expect(transports[0]!.requests[1]).toEqual({ method: 'thread/start', params: { cwd: '/repo', model: 'gpt-5' } });
    expect(transports).toHaveLength(1);
    expect(transports[0]!.closed).toBe(false);
    catalog.close();
    expect(transports[0]!.closed).toBe(true);
    expect(vi.isMockFunction(factory)).toBe(false);
  });
  it.each([
    [{ account: null, requiresOpenaiAuth: true }, 'signed-out'],
    [{ account: { type: 'apiKey' }, requiresOpenaiAuth: true }, 'available'],
    [{ account: null, requiresOpenaiAuth: false }, 'available'],
  ])('distinguishes authentication state from empty history', async (account, state) => {
    const transport = new FakeTransport((method) => method === 'account/read' ? account : { data: [] });
    const catalog = new CodexCatalog({ transportFactory: () => transport as unknown as CodexAppServerTransport });
    expect(await catalog.listSessions()).toEqual([]);
    expect(await catalog.getAvailability()).toMatchObject({ state });
    catalog.close();
  });

  it('reports missing CLI and recovers after a failed connection', async () => {
    let attempts = 0;
    const catalog = new CodexCatalog({ transportFactory: () => ({
      connect: async () => { if (++attempts === 1) throw new Error(CODEX_NOT_INSTALLED_MESSAGE); },
      request: async () => ({ account: null, requiresOpenaiAuth: false }),
      close: () => {},
    }) as unknown as CodexAppServerTransport });
    expect(await catalog.getAvailability()).toMatchObject({ state: 'not-installed' });
    expect(await catalog.getAvailability()).toMatchObject({ state: 'available' });
  });

});
