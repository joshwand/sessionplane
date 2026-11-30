import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';

import {
  MODEL_PICKER_RECENTS_LIMIT,
  MODEL_SHORTLIST_STAR_LIMIT,
  type ModelShortlist,
  type ModelShortlistKey,
  type ProviderProfile,
} from '@sessionplane/protocol';

import {
  loadModelShortlistStore,
  recordRecent,
  saveModelShortlistStore,
  setStarred,
  shortlistFor,
  shortlistKeyString,
} from '../src/model-shortlist-store.js';
import { DaemonServer } from '../src/server.js';
import type { ModelChoice, Runner, RunnerEvents, RunnerStatus } from '../src/runners/runner.js';

class FakeRunner implements Runner {
  readonly kind = 'fake';
  status: RunnerStatus = 'idle';
  constructor(private readonly events: RunnerEvents) {}
  async start(): Promise<void> {
    this.events.onStatus('idle');
  }
  send(): void {}
  async interrupt(): Promise<void> {}
  async setPermissionMode(): Promise<void> {}
  static rejectSetModel = false;
  async setModel(): Promise<void> {
    if (FakeRunner.rejectSetModel) throw new Error('setModel failed');
  }
  async listModels(): Promise<ModelChoice[]> {
    return [];
  }
  respondPermission(): boolean {
    return false;
  }
  async stop(): Promise<void> {
    this.status = 'exited';
    this.events.onStatus('exited');
  }
  exit(): void {
    this.status = 'exited';
    this.events.onStatus('exited');
  }
}

const PROFILE: ProviderProfile = {
  id: 'profile-a',
  displayName: 'A',
  baseUrl: 'https://a.example',
  harnesses: ['claude'],
  credentialEnvVar: 'A_API_KEY',
  catalog: [{ id: 'a/opus', canonical: 'claude-opus-4.1' }],
  primaryModel: 'a/opus',
  subagentModel: 'a/opus',
};

type Notification = { method: string; params: { key: ModelShortlistKey; shortlist: ModelShortlist } };

async function connect(port: number, token: string) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc?token=${token}`);
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  let nextId = 1;
  const notifications: Notification[] = [];
  const pending = new Map<number, (m: { result?: unknown; error?: { code: number; message: string } }) => void>();
  socket.on('message', (data) => {
    const m = JSON.parse(String(data));
    if (m.id !== undefined) pending.get(m.id)?.(m);
    else if (m.method === 'models.shortlistChanged') notifications.push(m);
  });
  return {
    notifications,
    close: () => socket.close(),
    async call<T>(method: string, params: unknown = {}): Promise<T> {
      const id = nextId++;
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      const response = await new Promise<{ result?: unknown; error?: { code: number; message: string } }>(
        (resolve) => pending.set(id, resolve),
      );
      if (response.error) throw new Error(`${response.error.code}: ${response.error.message}`);
      return response.result as T;
    },
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 50));

describe('model shortlist store', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });
  const tmp = () => {
    const root = mkdtempSync(join(tmpdir(), 'sessionplane-shortlist-store-'));
    roots.push(root);
    return root;
  };

  it('round trips through disk', async () => {
    const path = join(tmp(), 'sub', 'model-shortlist.json');
    const store = new Map();
    setStarred(store, { profileId: 'p' }, 'm1', true);
    recordRecent(store, { provider: 'codex' }, 'x');
    await saveModelShortlistStore(path, store);
    expect(JSON.parse(readFileSync(path, 'utf8')).version).toBe(1);
    const loaded = await loadModelShortlistStore(path);
    expect(shortlistFor(loaded, { profileId: 'p' })).toEqual({ starred: ['m1'], recents: [] });
    expect(shortlistFor(loaded, { provider: 'codex' })).toEqual({ starred: [], recents: ['x'] });
    expect(shortlistKeyString({ profileId: 'p' })).toBe('profile:p');
    expect(shortlistKeyString({ provider: 'codex' })).toBe('provider:codex');
  });

  it('tolerates missing, corrupt, wrong-version and garbage entries', async () => {
    const root = tmp();
    expect((await loadModelShortlistStore(join(root, 'none.json'))).size).toBe(0);
    const path = join(root, 'f.json');
    writeFileSync(path, '{not json');
    expect((await loadModelShortlistStore(path)).size).toBe(0);
    writeFileSync(path, JSON.stringify({ version: 2, entries: {} }));
    expect((await loadModelShortlistStore(path)).size).toBe(0);
    writeFileSync(
      path,
      JSON.stringify({
        version: 1,
        entries: {
          'profile:ok': { starred: ['a', 'a', 7, ' '], recents: 'bad' },
          'bogus:key': { starred: ['z'], recents: [] },
          'provider:nope': { starred: ['z'], recents: [] },
          'provider:claude': 5,
        },
      }),
    );
    const loaded = await loadModelShortlistStore(path);
    expect([...loaded.keys()]).toEqual(['profile:ok']);
    expect(shortlistFor(loaded, { profileId: 'ok' })).toEqual({ starred: ['a'], recents: [] });
  });

  it('keeps recents most-recent-first, deduped and capped, and head re-record is a no-op', () => {
    const store = new Map();
    const key = { profileId: 'p' };
    for (let i = 0; i < MODEL_PICKER_RECENTS_LIMIT + 3; i++) expect(recordRecent(store, key, `m${i}`)).toBe(true);
    const recents = shortlistFor(store, key).recents;
    expect(recents).toHaveLength(MODEL_PICKER_RECENTS_LIMIT);
    expect(recents[0]).toBe(`m${MODEL_PICKER_RECENTS_LIMIT + 2}`);
    expect(recordRecent(store, key, recents[0])).toBe(false);
    expect(recordRecent(store, key, recents[2])).toBe(true);
    const after = shortlistFor(store, key).recents;
    expect(after[0]).toBe(recents[2]);
    expect(new Set(after).size).toBe(after.length);
  });

  it('stars idempotently and refuses beyond the cap', () => {
    const store = new Map();
    const key = { provider: 'claude' } as const;
    expect(setStarred(store, key, 'a', true)).toBe('changed');
    expect(setStarred(store, key, 'a', true)).toBe('unchanged');
    expect(setStarred(store, key, 'b', false)).toBe('unchanged');
    setStarred(store, key, 'b', true);
    expect(shortlistFor(store, key).starred).toEqual(['a', 'b']);
    expect(setStarred(store, key, 'a', false)).toBe('changed');
    for (let i = 0; i < MODEL_SHORTLIST_STAR_LIMIT; i++) setStarred(store, key, `s${i}`, true);
    expect(shortlistFor(store, key).starred).toHaveLength(MODEL_SHORTLIST_STAR_LIMIT);
    expect(setStarred(store, key, 'over', true)).toBe('limit');
  });
});

describe('model shortlist RPCs', () => {
  const roots: string[] = [];
  const servers: DaemonServer[] = [];
  afterEach(async () => {
    FakeRunner.rejectSetModel = false;
    await Promise.all(servers.splice(0).map((s) => s.close()));
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  function makeEnv(existingRoot?: string) {
    const root = existingRoot ?? mkdtempSync(join(tmpdir(), 'sessionplane-shortlist-rpc-'));
    if (existingRoot === undefined) roots.push(root);
    mkdirSync(root, { recursive: true });
    return {
      root,
      env: {
        claudeDir: join(root, '.claude'),
        claudeStateFile: join(root, '.claude.json'),
        stateDir: join(root, '.sessionplane'),
      },
    };
  }

  async function start(existingRoot?: string) {
    const { root, env } = makeEnv(existingRoot);
    const server = new DaemonServer(env);
    servers.push(server);
    const runners: FakeRunner[] = [];
    server.runnerFactory = (events) => {
      const runner = new FakeRunner(events);
      runners.push(runner);
      return runner;
    };
    const info = await server.listen();
    const client = await connect(info.port, info.token);
    return { root, env, server, client, runners, info };
  }

  const waitWrites = (server: DaemonServer) =>
    (server as unknown as { modelShortlistWrites: Promise<void> }).modelShortlistWrites;

  it('advertises the capability', async () => {
    const { client } = await start();
    const status = await client.call<{ capabilities?: { modelShortlist?: { rpcVersion: number } } }>('daemon.status');
    expect(status.capabilities?.modelShortlist).toEqual({ rpcVersion: 1 });
  });

  it('stars, unstars, notifies every connection on change only, and survives restart', async () => {
    const { root, server, client, info } = await start();
    const second = await connect(info.port, info.token);
    const key = { profileId: 'profile-a' };
    expect(await client.call<ModelShortlist>('models.shortlist.get', { key })).toEqual({ starred: [], recents: [] });

    const starred = await client.call<ModelShortlist>('models.shortlist.star', { key, modelId: 'm1', starred: true });
    expect(starred.starred).toEqual(['m1']);
    await flush();
    expect(client.notifications).toHaveLength(1);
    expect(second.notifications).toHaveLength(1);
    expect(second.notifications[0].params).toMatchObject({ key, shortlist: { starred: ['m1'], recents: [] } });

    await client.call('models.shortlist.star', { key, modelId: 'm1', starred: true });
    await client.call('models.shortlist.star', { key, modelId: 'zz', starred: false });
    await flush();
    expect(client.notifications).toHaveLength(1);

    await waitWrites(server);
    await server.close();
    servers.length = 0;
    const restarted = await start(root);
    expect(await restarted.client.call<ModelShortlist>('models.shortlist.get', { key })).toEqual({
      starred: ['m1'],
      recents: [],
    });
    await restarted.client.call('models.shortlist.star', { key, modelId: 'm1', starred: false });
    await flush();
    expect(restarted.client.notifications).toHaveLength(1);
    expect(restarted.client.notifications[0].params.shortlist.starred).toEqual([]);
  });

  it('rejects invalid params and star beyond the cap', async () => {
    const { client } = await start();
    const key = { provider: 'claude' };
    await expect(client.call('models.shortlist.star', { key, modelId: '  ', starred: true })).rejects.toThrow(/-32602/);
    await expect(client.call('models.shortlist.star', { key: {}, modelId: 'a', starred: true })).rejects.toThrow(/-32602/);
    await expect(
      client.call('models.shortlist.star', { key: { profileId: 'p', provider: 'claude' }, modelId: 'a', starred: true }),
    ).rejects.toThrow(/-32602/);
    await expect(client.call('models.shortlist.star', { key: { provider: 'x' }, modelId: 'a', starred: true })).rejects.toThrow(/-32602/);
    await expect(client.call('models.shortlist.star', { key, modelId: 'a', starred: 'yes' })).rejects.toThrow(/-32602/);
    await expect(client.call('models.shortlist.get', { key: { profileId: '' } })).rejects.toThrow(/-32602/);
    for (let i = 0; i < MODEL_SHORTLIST_STAR_LIMIT; i++) {
      await client.call('models.shortlist.star', { key, modelId: `s${i}`, starred: true });
    }
    await expect(client.call('models.shortlist.star', { key, modelId: 'over', starred: true })).rejects.toThrow(/-32602/);
    // Unstarring still works at the cap.
    await client.call('models.shortlist.star', { key, modelId: 's0', starred: false });
  });

  it('records recents via create, setModel and resume, keyed by profile or provider', async () => {
    const { root, client, runners } = await start();
    const get = (key: ModelShortlistKey) => client.call<ModelShortlist>('models.shortlist.get', { key });

    const plain = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: root,
      model: 'sonnet',
    });
    expect((await get({ provider: 'claude' })).recents).toEqual(['sonnet']);
    await client.call('sessions.setModel', { sessionId: plain.session.sessionId, model: 'opus' });
    await client.call('sessions.setModel', { sessionId: plain.session.sessionId, model: 'opus' });
    expect((await get({ provider: 'claude' })).recents).toEqual(['opus', 'sonnet']);

    const profiled = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: root,
      profile: PROFILE,
      profileSecret: 'secret',
      model: 'a/opus',
    });
    await client.call('sessions.setModel', { sessionId: profiled.session.sessionId, model: 'a/haiku' });
    expect((await get({ profileId: 'profile-a' })).recents).toEqual(['a/haiku', 'a/opus']);
    expect((await get({ provider: 'claude' })).recents).toEqual(['opus', 'sonnet']);

    // Resume with a model after the runner exited.
    runners[0].exit();
    await flush();
    await client.call('sessions.resume', { sessionId: plain.session.sessionId, model: 'haiku' });
    expect((await get({ provider: 'claude' })).recents[0]).toBe('haiku');
  });

  it('ignores blank models, trims padded IDs, and trims stars', async () => {
    const { root, client } = await start();
    const get = (key: ModelShortlistKey) => client.call<ModelShortlist>('models.shortlist.get', { key });
    const created = await client.call<{ session: { sessionId: string } }>('sessions.create', { cwd: root });
    const sessionId = created.session.sessionId;
    await client.call('sessions.setModel', { sessionId, model: '   ' });
    expect((await get({ provider: 'claude' })).recents).toEqual([]);
    await client.call('sessions.setModel', { sessionId, model: '  opus  ' });
    expect((await get({ provider: 'claude' })).recents).toEqual(['opus']);
    const starred = await client.call<ModelShortlist>('models.shortlist.star', {
      key: { provider: 'claude' },
      modelId: ' sonnet ',
      starred: true,
    });
    expect(starred.starred).toEqual(['sonnet']);
  });

  it('records a profiled resume with a model under the profile key', async () => {
    const { root, client, runners } = await start();
    const created = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: root,
      profile: PROFILE,
      profileSecret: 'secret',
    });
    runners[0].exit();
    await flush();
    await client.call('sessions.resume', {
      sessionId: created.session.sessionId,
      profile: PROFILE,
      profileSecret: 'secret',
      model: 'a/sonnet',
    });
    const profileList = await client.call<ModelShortlist>('models.shortlist.get', { key: { profileId: 'profile-a' } });
    expect(profileList.recents).toEqual(['a/sonnet']);
    const providerList = await client.call<ModelShortlist>('models.shortlist.get', { key: { provider: 'claude' } });
    expect(providerList.recents).toEqual([]);
  });

  it('records nothing when the runner rejects setModel', async () => {
    const { root, client } = await start();
    const created = await client.call<{ session: { sessionId: string } }>('sessions.create', { cwd: root });
    FakeRunner.rejectSetModel = true;
    await expect(
      client.call('sessions.setModel', { sessionId: created.session.sessionId, model: 'opus' }),
    ).rejects.toThrow();
    const list = await client.call<ModelShortlist>('models.shortlist.get', { key: { provider: 'claude' } });
    expect(list.recents).toEqual([]);
  });
});
