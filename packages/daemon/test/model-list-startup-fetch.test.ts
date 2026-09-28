// TASK-97 AC #3: when no model list is saved for a provider, listen() must
// fetch one in the background with a short-lived process and save it, so a
// 'done' session's model picker is populated on a fresh install without
// starting that session. Uses injected fakes (DaemonServerOptions.modelListFetchers)
// so no real Claude/Codex process is ever spawned here.

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DaemonServer } from '../src/server.js';
import type { ModelChoice } from '../src/runners/runner.js';

const CLAUDE_MODELS: ModelChoice[] = [{ value: 'sonnet', displayName: 'Sonnet' }];
const CODEX_MODELS: ModelChoice[] = [{ value: 'gpt-5-codex', displayName: 'GPT-5 Codex' }];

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

describe('startup model list fetch', () => {
  const roots: string[] = [];
  const servers: DaemonServer[] = [];

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => s.close()));
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  function makeRoot(): { root: string; env: { claudeDir: string; claudeStateFile: string; vsagentDir: string; codexHome: string } } {
    const root = mkdtempSync(join(tmpdir(), 'vsagent-model-startup-fetch-'));
    roots.push(root);
    const env = {
      claudeDir: join(root, '.claude'),
      claudeStateFile: join(root, '.claude.json'),
      vsagentDir: join(root, '.vsagent'),
      codexHome: join(root, '.codex'),
    };
    return { root, env };
  }

  /** listen() never awaits the startup fetch; tests await the same field it stashes it in. */
  async function waitForStartupFetch(server: DaemonServer): Promise<void> {
    await (server as unknown as { modelListFetchStartup: Promise<void> }).modelListFetchStartup;
  }

  async function waitForModelListWrites(server: DaemonServer): Promise<void> {
    await (server as unknown as { modelListWrites: Promise<void> }).modelListWrites;
  }

  it('with an empty store, fetches and saves one list per configured provider', async () => {
    const { env } = makeRoot();
    const claudeFetch = vi.fn(async () => CLAUDE_MODELS);
    const codexFetch = vi.fn(async () => CODEX_MODELS);
    const server = new DaemonServer(env, undefined, {
      modelListFetchers: { claude: claudeFetch, codex: codexFetch },
    });
    servers.push(server);

    await server.listen();
    await waitForStartupFetch(server);
    await waitForModelListWrites(server);

    expect(claudeFetch).toHaveBeenCalledTimes(1);
    expect(codexFetch).toHaveBeenCalledTimes(1);
    const cachePath = join(env.vsagentDir, 'model-list-cache.json');
    const cache = JSON.parse(readFileSync(cachePath, 'utf8'));
    expect(cache.claude).toEqual(CLAUDE_MODELS);
    expect(cache.codex).toEqual(CODEX_MODELS);
  });

  it('with a saved list, does not fetch that provider again', async () => {
    const { env } = makeRoot();
    mkdirSync(env.vsagentDir, { recursive: true });
    writeFileSync(
      join(env.vsagentDir, 'model-list-cache.json'),
      JSON.stringify({ claude: CLAUDE_MODELS }),
    );
    const claudeFetch = vi.fn(async () => CLAUDE_MODELS);
    const codexFetch = vi.fn(async () => CODEX_MODELS);
    const server = new DaemonServer(env, undefined, {
      modelListFetchers: { claude: claudeFetch, codex: codexFetch },
    });
    servers.push(server);

    await server.listen();
    await waitForStartupFetch(server);

    expect(claudeFetch).not.toHaveBeenCalled();
    expect(codexFetch).toHaveBeenCalledTimes(1);
  });

  it('a failing fetch leaves the cache empty and does not affect startup or the other provider', async () => {
    const { env } = makeRoot();
    const claudeFetch = vi.fn(async () => {
      throw new Error('boom');
    });
    const codexFetch = vi.fn(async () => CODEX_MODELS);
    const server = new DaemonServer(env, undefined, {
      modelListFetchers: { claude: claudeFetch, codex: codexFetch },
    });
    servers.push(server);

    const info = await server.listen();
    expect(info.port).toBeGreaterThan(0);
    await waitForStartupFetch(server);
    await waitForModelListWrites(server);

    expect(claudeFetch).toHaveBeenCalledTimes(1);
    const cachePath = join(env.vsagentDir, 'model-list-cache.json');
    const cache = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, 'utf8')) : {};
    expect(cache.claude).toBeUndefined();
    expect(cache.codex).toEqual(CODEX_MODELS);
  });

  it('a timed-out fetch leaves the cache empty and does not affect startup', async () => {
    const { env } = makeRoot();
    const claudeFetch = vi.fn(() => new Promise<ModelChoice[]>(() => {
      // Never resolves; the daemon must not wait on it, nor let it fail
      // startup. Left dangling for vitest's own timeout to sweep up.
    }));
    const server = new DaemonServer(env, undefined, {
      modelListFetchers: { claude: claudeFetch },
    });
    servers.push(server);

    const startedAt = Date.now();
    const info = await server.listen();
    expect(Date.now() - startedAt).toBeLessThan(2000);
    expect(info.port).toBeGreaterThan(0);

    const cachePath = join(env.vsagentDir, 'model-list-cache.json');
    expect(existsSync(cachePath)).toBe(false);
  });

  it('models.list for a done session returns the fetched list', async () => {
    const { root, env } = makeRoot();
    const claudeFetch = vi.fn(async () => CLAUDE_MODELS);
    const server = new DaemonServer(env, undefined, {
      modelListFetchers: { claude: claudeFetch },
    });
    servers.push(server);

    const info = await server.listen();
    await waitForStartupFetch(server);
    await waitForModelListWrites(server);

    const client = await connect(info.port, info.token);
    // No session ever created/attached; models.list with no sessionId reads
    // the unprofiled 'claude' group straight from the persisted cache, the
    // same path a done session with no live runner anywhere falls through to.
    const result = await client.call<{ models: ModelChoice[] }>('models.list', {});
    expect(result.models).toEqual(CLAUDE_MODELS);
    client.close();
    void root;
  });
});
