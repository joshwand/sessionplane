// listModels() must scope candidates by provider AND profile id, not
// provider alone: a live profiled runner's custom catalog must never be
// cached as, or served from, the shared per-provider (unprofiled) list, and
// an unknown session must return [] without ever touching that cache. See
// TASK-97's review findings on the merged per-provider model list cache.

import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';

import type { ProviderProfile } from '@sessionplane/protocol';

import { DaemonServer } from '../src/server.js';
import type {
  ModelChoice,
  Runner,
  RunnerEvents,
  RunnerStatus,
} from '../src/runners/runner.js';

function profile(overrides: Partial<ProviderProfile> & { id: string }): ProviderProfile {
  return {
    displayName: overrides.id,
    baseUrl: `https://${overrides.id}.example`,
    harnesses: ['claude'],
    credentialEnvVar: `${overrides.id.toUpperCase()}_API_KEY`,
    catalog: [{ id: `${overrides.id}/opus`, canonical: 'claude-opus-4.1' }],
    primaryModel: `${overrides.id}/opus`,
    subagentModel: `${overrides.id}/opus`,
    ...overrides,
  };
}

const PROFILE_A = profile({ id: 'profile-a' });

const UNPROFILED_MODELS: ModelChoice[] = [{ value: 'sonnet', displayName: 'Sonnet' }];
const PROFILED_MODELS: ModelChoice[] = [{ value: 'profile-a/custom', displayName: 'Custom' }];
const OTHER_UNPROFILED_MODELS: ModelChoice[] = [{ value: 'haiku', displayName: 'Haiku' }];

/** Minimal runner double reporting a fixed or on-demand model list. */
class FakeRunner implements Runner {
  readonly kind = 'fake';
  status: RunnerStatus = 'idle';
  constructor(
    private readonly events: RunnerEvents,
    private readonly models: ModelChoice[] | (() => ModelChoice[]),
  ) {}
  async start(): Promise<void> {
    this.events.onStatus('idle');
  }
  send(): void {}
  async interrupt(): Promise<void> {}
  async setPermissionMode(): Promise<void> {}
  async listModels(): Promise<ModelChoice[]> {
    return typeof this.models === 'function' ? this.models() : this.models;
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

async function connect(port: number, token: string) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc?token=${token}`);
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  let nextId = 1;
  const pending = new Map<number, (m: { result?: unknown; error?: { code: number; message: string } }) => void>();
  socket.on('message', (data) => {
    const m = JSON.parse(String(data));
    if (m.id !== undefined) pending.get(m.id)?.(m);
  });
  return {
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

describe('models.list profile scoping', () => {
  const roots: string[] = [];
  const servers: DaemonServer[] = [];

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => s.close()));
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  /**
   * writeModelListStore fires the disk write without the RPC awaiting it
   * (see its own doc comment: a failed write must not fail the request), so
   * a test reading the cache file right after a models.list call has to
   * wait for that write to actually land first.
   */
  async function waitForModelListWrites(server: DaemonServer): Promise<void> {
    await (server as unknown as { modelListWrites: Promise<void> }).modelListWrites;
  }

  function makeRoot(): { root: string; env: { claudeDir: string; claudeStateFile: string; stateDir: string } } {
    const root = mkdtempSync(join(tmpdir(), 'sessionplane-model-profile-scope-'));
    roots.push(root);
    return {
      root,
      env: {
        claudeDir: join(root, '.claude'),
        claudeStateFile: join(root, '.claude.json'),
        stateDir: join(root, '.sessionplane'),
      },
    };
  }

  it('a live profiled runner never pollutes the shared unprofiled list, in memory or on disk', async () => {
    const { root, env } = makeRoot();
    const server = new DaemonServer(env);
    servers.push(server);
    const cachePath = join(env.stateDir, 'model-list-cache.json');

    // Unprofiled session first: its own runner's list feeds the shared cache.
    let unprofiledRunner: FakeRunner | undefined;
    server.runnerFactory = (events) => (unprofiledRunner = new FakeRunner(events, UNPROFILED_MODELS));
    const info = await server.listen();
    const client = await connect(info.port, info.token);
    const created = await client.call<{ session: { sessionId: string } }>('sessions.create', { cwd: root });
    const unprofiledSessionId = created.session.sessionId;
    await client.call('models.list', { sessionId: unprofiledSessionId });
    await waitForModelListWrites(server);
    const cacheAfterUnprofiled = JSON.parse(readFileSync(cachePath, 'utf8'));
    expect(cacheAfterUnprofiled.claude).toEqual(UNPROFILED_MODELS);

    // Profiled session next: its own runner reports a different, profile-
    // specific catalog. It must be served to that session...
    server.runnerFactory = (events) => new FakeRunner(events, PROFILED_MODELS);
    const createdProfiled = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: root,
      profile: PROFILE_A,
      profileSecret: 'secret-a',
    });
    const profiledSessionId = createdProfiled.session.sessionId;
    const profiledResult = await client.call<{ models: ModelChoice[] }>('models.list', {
      sessionId: profiledSessionId,
    });
    expect(profiledResult.models).toEqual(PROFILED_MODELS);
    await waitForModelListWrites(server);

    // ...but never overwrite the shared cache on disk...
    const cacheAfterProfiled = JSON.parse(readFileSync(cachePath, 'utf8'));
    expect(cacheAfterProfiled.claude).toEqual(UNPROFILED_MODELS);

    // ...nor be served back to the unprofiled session once its own runner
    // exits and it falls through to the persisted cache, which the profiled
    // runner's own live listing (still attached, same provider, different
    // profile) must not be consulted for either.
    unprofiledRunner?.exit();
    const unprofiledAgain = await client.call<{ models: ModelChoice[] }>('models.list', {
      sessionId: unprofiledSessionId,
    });
    expect(unprofiledAgain.models).toEqual(UNPROFILED_MODELS);

    client.close();
  });

  it('two live unprofiled runners of the same provider: a target with no models of its own falls through to the other', async () => {
    const { root, env } = makeRoot();
    const server = new DaemonServer(env);
    servers.push(server);

    server.runnerFactory = (events) => new FakeRunner(events, []);
    const info = await server.listen();
    const client = await connect(info.port, info.token);
    const createdA = await client.call<{ session: { sessionId: string } }>('sessions.create', { cwd: root });
    const sessionA = createdA.session.sessionId;

    server.runnerFactory = (events) => new FakeRunner(events, OTHER_UNPROFILED_MODELS);
    await client.call<{ session: { sessionId: string } }>('sessions.create', { cwd: root });

    // Session A's own runner reports an empty list; same provider, same
    // (unprofiled) group as session B's live runner, so A's models.list
    // falls through to B's runner rather than stopping at the empty result.
    const result = await client.call<{ models: ModelChoice[] }>('models.list', { sessionId: sessionA });
    expect(result.models).toEqual(OTHER_UNPROFILED_MODELS);

    client.close();
  });

  it('an unknown session returns an empty list and leaves the cache untouched', async () => {
    const { root, env } = makeRoot();
    const server = new DaemonServer(env);
    servers.push(server);
    const cachePath = join(env.stateDir, 'model-list-cache.json');

    server.runnerFactory = (events) => new FakeRunner(events, UNPROFILED_MODELS);
    const info = await server.listen();
    const client = await connect(info.port, info.token);
    const created = await client.call<{ session: { sessionId: string } }>('sessions.create', { cwd: root });
    await client.call('models.list', { sessionId: created.session.sessionId });
    await waitForModelListWrites(server);
    const before = readFileSync(cachePath, 'utf8');

    const result = await client.call<{ models: ModelChoice[] }>('models.list', {
      sessionId: 'no-such-session-id',
    });
    expect(result.models).toEqual([]);
    const after = readFileSync(cachePath, 'utf8');
    expect(after).toBe(before);

    client.close();
  });
});

describe('model-list-cache.json atomic write', () => {
  const roots: string[] = [];

  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  it('leaves no temp file behind and the final file is valid JSON', async () => {
    const { saveModelListStore, modelListStorePath } = await import('../src/model-list-store.js');
    const root = mkdtempSync(join(tmpdir(), 'sessionplane-model-cache-atomic-'));
    roots.push(root);
    const env = { claudeDir: join(root, '.claude'), claudeStateFile: join(root, '.claude.json'), stateDir: join(root, '.sessionplane') };
    const path = modelListStorePath(env as Parameters<typeof modelListStorePath>[0]);

    await saveModelListStore(path, new Map([['claude', UNPROFILED_MODELS]]));

    expect(existsSync(path)).toBe(true);
    const entries = readdirSync(env.stateDir);
    expect(entries.filter((name) => name.endsWith('.tmp'))).toEqual([]);
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    expect(parsed.claude).toEqual(UNPROFILED_MODELS);
  });
});
