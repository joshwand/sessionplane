// Codex provider selection through the public RPC surface.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Session } from '@sessionplane/protocol';

import { CodexAppServerTransport, CodexRpcError } from '../src/runners/codex-app-server.js';
import { CodexFeed, type CodexFeedEvents } from '../src/codex-feed.js';
import type { CodexCatalog } from '../src/codex-catalog.js';
import type {
  PermissionDecision,
  Runner,
  RunnerEvents,
  RunnerStartOptions,
  RunnerStatus,
} from '../src/runners/runner.js';
import { DaemonServer } from '../src/server.js';

class FakeCodexRunner implements Runner {
  readonly kind = 'codex';
  status: RunnerStatus = 'starting';
  startOptions: RunnerStartOptions | undefined;
  readonly sent: string[] = [];
  compacted = 0;
  readonly renamed: (string | undefined)[] = [];

  constructor(private readonly events: RunnerEvents) {}

  async start(options: RunnerStartOptions): Promise<string | void> {
    this.startOptions = options;
    this.status = 'idle';
    // Fresh Codex threads get their authoritative id from thread/start. Match
    // the real runner by withholding the status callback until the daemon has
    // re-keyed it.
    if (options.fresh === true) return 'codex-thread-1';
    this.events.onStatus('idle');
  }

  emitNotice(message: string): void { this.events.onNotice?.(message); }

  emitStatus(status: RunnerStatus): void { this.status = status; this.events.onStatus(status); }

  emitDelta(text: string): void { this.events.onDelta('text', text); }

  send(text: string): void {
    this.sent.push(text);
  }

  async compact(): Promise<void> {
    if (this.status !== 'idle') throw new Error('runner is busy');
    this.compacted += 1;
    this.emitStatus('running');
  }

  async rename(name?: string): Promise<void> {
    if (this.status !== 'idle') throw new Error('runner is busy');
    this.renamed.push(name);
  }

  respondPermission(_requestId: string, _decision: PermissionDecision): boolean {
    return false;
  }

  async interrupt(): Promise<void> {}

  async stop(): Promise<void> {
    this.exit();
  }

  exit(): void {
    this.status = 'exited';
    this.events.onStatus('exited');
  }
}

async function connect(port: number, token: string) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc?token=${token}`);
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  const notifications: {method: string; params: unknown}[] = [];
  let nextId = 1;
  const pending = new Map<number, (message: { result?: unknown; error?: { code: number; message: string } }) => void>();
  socket.on('message', (data) => {
    const message = JSON.parse(String(data)) as {
      id?: number;
      method?: string;
      params?: unknown;
      result?: unknown;
      error?: { code: number; message: string };
    };
    if (message.method !== undefined) notifications.push({method: message.method, params: message.params});
    if (message.id !== undefined) pending.get(message.id)?.(message);
  });
  return {
    notifications,
    close: () => socket.close(),
    async call<T>(method: string, params: unknown = {}): Promise<T> {
      const id = nextId++;
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      const response = await new Promise<{
        result?: unknown;
        error?: { code: number; message: string };
      }>((resolve) => pending.set(id, resolve));
      pending.delete(id);
      if (response.error !== undefined) throw new Error(`${response.error.code}: ${response.error.message}`);
      return response.result as T;
    },
  };
}

const roots: string[] = [];
const servers: DaemonServer[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(servers.splice(0).map((server) => server.close()));
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('Codex RPC integration', () => {
  it('creates, lists, resumes, and sends with the Codex catalog and runner', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sessionplane-codex-rpc-'));
    roots.push(root);
    const session: Session = {
      sessionId: 'codex-thread-1',
      provider: 'codex',
      project: { rootPath: root, name: root.split('/').at(-1)! },
      title: 'New Codex session',
      status: 'done',
      liveness: 'cold',
      lastActivityAt: '2026-08-15T00:00:00.000Z',
      transcriptPath: 'codex:codex-thread-1',
    };
    const catalog = {
      close() {},
      async getAvailability() { return { state: 'available' }; },
      async listSessions(projectPath?: string) {
        return projectPath === undefined || projectPath === root ? [{ ...session }] : [];
      },
      async findSession(sessionId: string) {
        return sessionId === session.sessionId ? { ...session } : undefined;
      },
    } as unknown as CodexCatalog;

    const server = new DaemonServer({
      claudeDir: join(root, '.claude'),
      claudeStateFile: join(root, '.claude.json'),
      stateDir: join(root, '.sessionplane'),
    }, undefined, { codexCatalog: catalog });
    servers.push(server);
    const codexRunners: FakeCodexRunner[] = [];
    server.codexRunnerFactory = (events) => {
      const runner = new FakeCodexRunner(events);
      codexRunners.push(runner);
      return runner;
    };
    let claudeRunnerSelections = 0;
    server.runnerFactory = () => {
      claudeRunnerSelections += 1;
      throw new Error('Claude runner must not be selected for a Codex session');
    };

    const info = await server.listen();
    const client = await connect(info.port, info.token);
    const created = await client.call<{ session: Session }>('sessions.create', {
      cwd: root,
      provider: 'codex',
      model: 'gpt-5',
    });
    expect(created.session).toMatchObject({ sessionId: session.sessionId, provider: 'codex' });
    expect(codexRunners[0]?.startOptions).toMatchObject({
      cwd: root,
      model: 'gpt-5',
      fresh: true,
    });
    expect(codexRunners[0]?.startOptions?.sessionId).not.toBe(session.sessionId);

    const listed = await client.call<Session[]>('sessions.list', {});
    expect(listed).toEqual(expect.arrayContaining([
      expect.objectContaining({ sessionId: session.sessionId, provider: 'codex' }),
    ]));

    // Catalog metadata already exists and removes the created placeholder.
    // The first subscription must still know that no user turn has persisted.
    const connectMock = vi.spyOn(CodexAppServerTransport.prototype, 'connect').mockResolvedValue();
    const closeMock = vi.spyOn(CodexAppServerTransport.prototype, 'close').mockImplementation(() => {});
    const requestMock = vi.spyOn(CodexAppServerTransport.prototype, 'request').mockImplementation(async (method, rawParams) => {
      const params = rawParams as Record<string, unknown>;
      if (method === 'thread/read' && params['includeTurns'] === false) return { thread: { id: session.sessionId, turns: [] } };
      throw new CodexRpcError(-32601, 'list_turns is not supported yet');
    });
    expect(await client.call('sessions.subscribe', { sessionId: session.sessionId })).toMatchObject({ items: [] });
    await client.call('sessions.unsubscribe', { sessionId: session.sessionId });
    codexRunners[0]!.emitStatus('running');
    codexRunners[0]!.emitStatus('idle');
    await expect(client.call('sessions.subscribe', { sessionId: session.sessionId })).rejects.toThrow('list_turns');
    connectMock.mockRestore(); closeMock.mockRestore(); requestMock.mockRestore();

    codexRunners[0]!.exit();
    await client.call('sessions.resume', { sessionId: session.sessionId });
    expect(codexRunners).toHaveLength(2);
    expect(codexRunners[1]?.startOptions).toMatchObject({ sessionId: session.sessionId, cwd: root });

    await client.call('sessions.send', { sessionId: session.sessionId, text: 'Fix the failing test' });
    expect(codexRunners[1]?.sent).toEqual(['Fix the failing test']);
    await expect(client.call('commands.list', { provider: 'codex' })).resolves.toEqual([
      { name: 'compact', description: 'Compact the conversation context', source: 'builtin' },
      { name: 'rename', description: 'Rename the conversation', source: 'builtin' },
    ]);
    await expect(client.call('sessions.command', { sessionId: session.sessionId, command: 'rename', name: '  Focused thread  ' })).resolves.toEqual({ ok: true });
    expect(codexRunners[1]?.renamed).toEqual(['Focused thread']);
    expect(codexRunners[1]?.sent).toEqual(['Fix the failing test']);
    const pool = (server as unknown as { codexPool: { observers: Set<(notification: { method: string; params: unknown }) => void> } }).codexPool;
    for (const observer of pool.observers) observer({ method: 'thread/name/updated', params: { threadId: session.sessionId, threadName: 'Focused thread' } });
    await vi.waitFor(() => expect(client.notifications).toContainEqual(expect.objectContaining({
      method: 'session.updated', params: expect.objectContaining({ session: expect.objectContaining({ sessionId: session.sessionId, title: 'Focused thread' }) }),
    })));
    await new Promise<void>(resolve => setImmediate(resolve));
    const titleUpdates = client.notifications.filter(notification => notification.method === 'session.updated');
    expect(titleUpdates.at(-1)).toEqual(expect.objectContaining({
      params: expect.objectContaining({ session: expect.objectContaining({ sessionId: session.sessionId, title: 'Focused thread' }) }),
    }));
    await expect(client.call('sessions.command', { sessionId: session.sessionId, command: 'rename', name: ' \t ' }))
      .resolves.toEqual({ ok: true });
    expect(codexRunners[1]?.renamed).toEqual(['Focused thread', undefined]);
    await expect(client.call('sessions.command', { sessionId: session.sessionId, command: 'rename', name: 42 }))
      .rejects.toThrow('name must be a string');
    await expect(client.call('sessions.command', { sessionId: session.sessionId, command: 'compact' })).resolves.toEqual({ ok: true });
    expect(codexRunners[1]?.compacted).toBe(1);
    await expect(client.call('sessions.command', { sessionId: session.sessionId, command: 'compact' })).rejects.toThrow('busy');
    await expect(client.call('sessions.send', { sessionId: session.sessionId, text: '/compact' })).rejects.toThrow('supported session command');
    await expect(client.call('sessions.send', { sessionId: session.sessionId, text: '/rename Focused thread' })).rejects.toThrow('supported session command');
    await expect(client.call('sessions.interruptAndSend', { sessionId: session.sessionId, text: '/compact anything' })).rejects.toThrow('supported session command');
    codexRunners[1]!.emitStatus('idle');
    expect(claudeRunnerSelections).toBe(0);

    // Feed updates are the sole text source for Codex; runner deltas would
    // otherwise create a second ephemeral assistant row in the client.
    let feedEvents!: CodexFeedEvents;
    vi.spyOn(CodexFeed.prototype, 'start').mockResolvedValue([]);
    vi.spyOn(CodexFeed.prototype, 'subscribe').mockImplementation(events => {
      feedEvents = events; return () => {};
    });
    await expect(client.call('sessions.subscribe', { sessionId: session.sessionId, tail: 0 })).rejects.toThrow('tail must be');
    for (let i = 0; i < 55; i++) codexRunners[1]!.emitNotice(`Earlier notice ${i}`);
    codexRunners[1]!.emitNotice('MCP form unsupported; request declined.');
    const initialWithNotice = await client.call<{items: {id: string; text?: string}[]}>('sessions.subscribe', { sessionId: session.sessionId, tail: 2 });
    expect(initialWithNotice.items).toHaveLength(50);
    expect(initialWithNotice.items).toContainEqual(expect.objectContaining({ text: 'MCP form unsupported; request declined.' }));
    const noticeId = initialWithNotice.items.find(item => item.text?.includes('MCP form'))!.id;
    const repeatedSnapshot = await client.call<{items: {id: string}[]}>('sessions.subscribe', { sessionId: session.sessionId, tail: 2 });
    expect(repeatedSnapshot.items.filter(item => item.id === noticeId)).toHaveLength(1);
    const item = { kind: 'assistant-text' as const, id: 'answer', text: 'hello' };
    feedEvents.onAppend(item);
    codexRunners[1]!.emitDelta('hello');
    feedEvents.onReplace({ ...item, text: 'hello world' });
    codexRunners[1]!.emitDelta(' world');
    await new Promise(resolve => setTimeout(resolve, 100));
    await client.call('sessions.list');
    expect(client.notifications.filter(n => n.method.startsWith('chat.')).map(n => n.method))
      .toEqual(['chat.append', 'chat.replace']);
    client.close();
  });

  it('rejects native commands for detached and non-Codex sessions without invoking a runner', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sessionplane-codex-command-rejections-'));
    roots.push(root);
    const server = new DaemonServer({
      claudeDir: join(root, '.claude'), claudeStateFile: join(root, '.claude.json'), stateDir: join(root, '.sessionplane'),
    }, undefined, { codexCatalog: null });
    servers.push(server);
    const internal = server as unknown as { findSessionAnywhere(id: string): Promise<Session | undefined> };
    internal.findSessionAnywhere = async (id) => id === 'claude-session' ? {
      sessionId: id, provider: 'claude', project: { rootPath: root, name: 'test' }, title: 'Claude',
      status: 'done', liveness: 'cold', lastActivityAt: new Date().toISOString(), transcriptPath: join(root, 'session.jsonl'),
    } : id === 'detached-codex' ? {
      sessionId: id, provider: 'codex', project: { rootPath: root, name: 'test' }, title: 'Codex',
      status: 'done', liveness: 'cold', lastActivityAt: new Date().toISOString(), transcriptPath: 'codex:detached-codex',
    } : undefined;
    const info = await server.listen();
    const client = await connect(info.port, info.token);
    await expect(client.call('sessions.command', { sessionId: 'claude-session', command: 'compact' }))
      .rejects.toThrow('only for attached Codex sessions');
    await expect(client.call('sessions.command', { sessionId: 'claude-session', command: 'rename', name: 'Nope' }))
      .rejects.toThrow('only for attached Codex sessions');
    await expect(client.call('sessions.command', { sessionId: 'detached-codex', command: 'compact' }))
      .rejects.toThrow('resume first');
    client.close();
  });
});

describe('Codex feature RPC routes', () => {
  it('pages, searches, lists profiles, marks settings inapplicable and rejects documents', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sessionplane-codex-features-'));
    roots.push(root);
    const session: Session = {sessionId:'features',provider:'codex',project:{rootPath:root,name:'test'},title:'Test',status:'done',liveness:'cold',lastActivityAt:new Date().toISOString(),transcriptPath:'codex:features'};
    const catalog = {close(){},async getAvailability(){return {state:'available'};},async listSessions(){return [session];},async findSession(id:string){return id===session.sessionId?session:undefined;}} as unknown as CodexCatalog;
    const server = new DaemonServer({claudeDir:join(root,'.claude'),claudeStateFile:join(root,'.claude.json'),stateDir:join(root,'.sessionplane')},undefined,{codexCatalog:catalog});
    servers.push(server);
    const methods: string[] = [];
    (server as unknown as {requestCodex(method:string,p:unknown):Promise<unknown>}).requestCodex = async(method,p) => {
      methods.push(method);
      if(method==='thread/items/list') {expect(p).toMatchObject({threadId:'features',cursor:'opaque',sortDirection:'desc'});return {data:[{item:{type:'agentMessage',id:'older',text:'old'}}],nextCursor:'more'};}
      if(method==='thread/search') return {data:[{thread:{id:'features',cwd:root,name:'Test'},snippet:'needle'}],nextCursor:null};
      if(method==='permissionProfile/list') return {data:[{id:'safe',description:'Read only',allowed:true}],nextCursor:null};
      throw new Error(method);
    };
    const info=await server.listen(); const client=await connect(info.port,info.token);
    expect(await client.call('sessions.loadEarlier',{sessionId:'features',cursor:'opaque'})).toMatchObject({items:[{id:'older'}],earlier:{cursor:'more'}});
    expect(await client.call('sessions.search',{query:'needle'})).toMatchObject({hits:[{provider:'codex',sessionId:'features'}]});
    expect(await client.call('sessions.settings',{sessionId:'features'})).toMatchObject({applicable:false,reason:expect.stringContaining('Claude')});
    expect(await client.call('sessions.permissionProfiles',{sessionId:'features'})).toMatchObject({data:[{id:'safe'}]});
    await expect(client.call('sessions.send',{sessionId:'features',text:'x',attachments:[{kind:'text',text:'document'}]})).rejects.toThrow('Codex does not support');
    expect(methods).toEqual(['thread/items/list','thread/search','permissionProfile/list']);
    client.close();
  });
});

describe('Codex lifecycle and partial search', () => {
  it('publishes removal after retiring a runner and preserves Claude search on Codex failure', async () => {
    const root=mkdtempSync(join(tmpdir(),'sessionplane-codex-removal-')); roots.push(root);
    const server=new DaemonServer({claudeDir:join(root,'.claude'),claudeStateFile:join(root,'.claude.json'),stateDir:join(root,'.sessionplane')},undefined,{codexCatalog:null}); servers.push(server);
    const internal=server as unknown as {requestCodex():Promise<unknown>;onCodexRemoved(id:string):void;runners:Map<string,Runner>;runnerEpoch:Map<string,number>;connections:Set<{socket:WebSocket}>};
    let codexSearchCalls = 0;
    internal.requestCodex=async()=>{codexSearchCalls++;throw new Error('signed out');};
    const info=await server.listen();const client=await connect(info.port,info.token);
    expect(await client.call('sessions.search',{query:'needle'})).toMatchObject({hits:[],stats:{truncated:false}});
    expect(codexSearchCalls).toBe(0);
    // Enabling a catalog now exercises visible partial results on provider failure.
    (server as unknown as {sessions:{codexCatalog:unknown}}).sessions.codexCatalog = {close(){},async getAvailability(){return {state:'available'};}};
    expect(await client.call('sessions.search',{query:'needle'})).toMatchObject({hits:[],stats:{truncated:true},warnings:[expect.stringContaining('signed out')]});
    let stopped=false;
    internal.runnerEpoch.set('deleted',123);
    internal.runners.set('deleted',{stop:async()=>{stopped=true;}} as Runner);
    internal.onCodexRemoved('deleted');
    expect(stopped).toBe(true);
    expect(internal.runners.has('deleted')).toBe(false);
    expect(internal.runnerEpoch.has('deleted')).toBe(false);
    await client.call('daemon.status');
    expect(client.notifications).toContainEqual({method:'session.removed',params:expect.objectContaining({sessionId:'deleted'})});
    client.close();
  });
});
