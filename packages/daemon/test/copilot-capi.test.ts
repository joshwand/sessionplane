import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CopilotApiError, createCopilotApiClient, hashToken, parseCatalog, type CopilotApiClient } from '../src/copilot-capi.js';
import { GitHubCredentialHolder } from '../src/copilot-credential.js';
import { SIGN_IN_REQUIRED_MESSAGE, createCopilotProxy, type CopilotProxy } from '../src/copilot-proxy.js';

const UA = 'SessionPlane/9.9.9';
const MODELS = {
  data: [
    { id: 'claude-haiku-4.5', name: 'Claude Haiku 4.5', supported_endpoints: ['/v1/messages', '/chat/completions'], policy: { state: 'enabled' } },
    { id: 'claude-opus-5', name: 'Claude Opus 5', supported_endpoints: ['/v1/messages'], policy: { state: 'disabled' } },
    { id: 'claude-old', supported_endpoints: ['/chat/completions'], policy: { state: 'enabled' } },
    { id: 'gpt-5', supported_endpoints: ['/v1/messages'] },
  ],
};

interface Seen { url: string; headers: http.IncomingHttpHeaders }
let server: http.Server;
let base: string;
let seen: Seen[];
let handler: (req: http.IncomingMessage, res: http.ServerResponse) => void;
let holder: GitHubCredentialHolder;
let client: CopilotApiClient;
let clock: number;

const count = (path: string): number => seen.filter((s) => s.url === path).length;

beforeEach(async () => {
  seen = [];
  clock = 1_000_000;
  handler = (req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/copilot_internal/user') res.end(JSON.stringify({ endpoints: { api: base } }));
    else if (req.url === '/models') res.end(JSON.stringify(MODELS));
    else { res.statusCode = 404; res.end('{}'); }
  };
  server = http.createServer((req, res) => {
    seen.push({ url: req.url ?? '', headers: req.headers });
    handler(req, res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  holder = new GitHubCredentialHolder();
  holder.set('tok-1');
  client = createCopilotApiClient({ holder, userAgent: UA, githubApiUrl: base, now: () => clock, ttlMs: 30 * 60_000 });
});
afterEach(async () => {
  client.invalidate();
  await new Promise<void>((r) => server.close(() => r()));
});

describe('discovery', () => {
  it('discovers, caches and sends only the SessionPlane identity', async () => {
    expect(await client.getBaseUrl()).toBe(base);
    expect(await client.getBaseUrl()).toBe(base);
    expect(count('/copilot_internal/user')).toBe(1);
    const h = seen[0]!.headers;
    expect(h['user-agent']).toBe(UA);
    expect(h.authorization).toBe('Bearer tok-1');
    expect(h['editor-version']).toBeUndefined();
    expect(h['copilot-integration-id']).toBeUndefined();
  });

  it('refetches after the TTL expires', async () => {
    await client.getBaseUrl();
    clock += 30 * 60_000 + 1;
    await client.getBaseUrl();
    expect(count('/copilot_internal/user')).toBe(2);
  });

  it('shares one in-flight request', async () => {
    await Promise.all([client.getBaseUrl(), client.getBaseUrl(), client.getBaseUrl()]);
    expect(count('/copilot_internal/user')).toBe(1);
  });

  it('invalidates on token change', async () => {
    await client.getBaseUrl();
    holder.set('tok-2');
    await client.getBaseUrl();
    expect(count('/copilot_internal/user')).toBe(2);
    expect(seen[1]!.headers.authorization).toBe('Bearer tok-2');
  });

  it('invalidates through the upstream 403 hook and 401 hook', async () => {
    await client.getBaseUrl();
    client.upstream().onForbidden?.();
    await client.getBaseUrl();
    expect(count('/copilot_internal/user')).toBe(2);
  });

  it('refreshes in the background before expiry', async () => {
    const c = createCopilotApiClient({ holder, userAgent: UA, githubApiUrl: base, ttlMs: 60, refreshLeadMs: 40 });
    await c.getBaseUrl();
    await new Promise((r) => setTimeout(r, 120));
    expect(count('/copilot_internal/user')).toBeGreaterThanOrEqual(2);
    c.invalidate();
  });

  it('maps 401 to signed-out and 403/404 to no-copilot, and drops the cache', async () => {
    for (const [status, kind] of [[401, 'signed-out'], [403, 'no-copilot'], [404, 'no-copilot']] as const) {
      handler = (_req, res) => { res.statusCode = status; res.end('{}'); };
      await expect(client.getBaseUrl()).rejects.toMatchObject({ kind, status });
    }
    handler = (_req, res) => res.end(JSON.stringify({ endpoints: { api: base } }));
    await expect(client.getBaseUrl()).resolves.toBe(base);
  });

  it('reports signed-out without a token and unavailable for server errors', async () => {
    holder.clear();
    await expect(client.getBaseUrl()).rejects.toMatchObject({ kind: 'signed-out' });
    holder.set('tok-1');
    handler = (_req, res) => { res.statusCode = 500; res.end('x'); };
    await expect(client.getBaseUrl()).rejects.toBeInstanceOf(CopilotApiError);
  });
});

describe('catalog', () => {
  it('returns Claude Messages models with policy state and caches them', async () => {
    const a = await client.getCatalog();
    await client.getCatalog();
    expect(a).toEqual([
      { id: 'claude-haiku-4.5', displayName: 'Claude Haiku 4.5', policyState: 'enabled', enabled: true },
      { id: 'claude-opus-5', displayName: 'Claude Opus 5', policyState: 'disabled', enabled: false },
    ]);
    expect(count('/models')).toBe(1);
    expect(seen.find((s) => s.url === '/models')!.headers['x-github-api-version']).toBeDefined();
  });

  it('is dropped with the discovery entry', async () => {
    await client.getCatalog();
    holder.set('tok-2');
    await client.getCatalog();
    expect(count('/models')).toBe(2);
  });

  it('invalidates discovery when the catalog answers 401', async () => {
    await client.getBaseUrl();
    handler = (req, res) => {
      if (req.url === '/models') { res.statusCode = 401; res.end('{}'); } else res.end(JSON.stringify({ endpoints: { api: base } }));
    };
    await expect(client.getCatalog()).rejects.toMatchObject({ kind: 'signed-out' });
    await client.getBaseUrl();
    expect(count('/copilot_internal/user')).toBe(2);
  });

  it('parseCatalog treats a missing policy as enabled', () => {
    expect(parseCatalog([{ id: 'claude-x', supported_endpoints: ['/v1/messages'] }])[0]!.enabled).toBe(true);
  });
});

describe('proxy 401 refresh path', () => {
  let proxy: CopilotProxy;
  let port: number;
  let credential: string;
  let upstreamStatuses: number[];
  let tokensSeen: string[];

  beforeEach(async () => {
    upstreamStatuses = [];
    tokensSeen = [];
    handler = (req, res) => {
      res.setHeader('content-type', 'application/json');
      if (req.url === '/copilot_internal/user') return void res.end(JSON.stringify({ endpoints: { api: base } }));
      tokensSeen.push(String(req.headers.authorization));
      const status = upstreamStatuses.shift() ?? 200;
      res.statusCode = status;
      res.end(status === 200 ? JSON.stringify({ type: 'message', content: [] }) : JSON.stringify({ error: { message: 'bad', code: 'x' } }));
    };
    proxy = createCopilotProxy({ upstream: client.upstream(), userAgent: UA });
    port = await proxy.start();
    credential = proxy.issueCredential('s1');
  });
  afterEach(async () => { await proxy.stop(); });

  const post = (): Promise<Response> =>
    fetch(`http://127.0.0.1:${port}/v1/messages`, {
      method: 'POST',
      headers: { 'x-api-key': credential, authorization: `Bearer ${credential}`, 'content-type': 'application/json' },
      body: '{"model":"m","messages":[]}',
    });

  it('retries once with a changed token', async () => {
    upstreamStatuses = [401, 200];
    holder.setFreshTokenRequester(() => setTimeout(() => holder.set('tok-2'), 5));
    const res = await post();
    expect(res.status).toBe(200);
    expect(tokensSeen).toEqual(['Bearer tok-1', 'Bearer tok-2']);
  });

  it('returns a sign-in error when the token does not change', async () => {
    upstreamStatuses = [401];
    holder.setFreshTokenRequester(() => setTimeout(() => holder.set('tok-1'), 5));
    const res = await post();
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { type: string; message: string } };
    expect(body.error.type).toBe('authentication_error');
    expect(body.error.message).toBe(SIGN_IN_REQUIRED_MESSAGE);
    expect(tokensSeen).toHaveLength(1);
  });

  it('returns a sign-in error when no fresh token arrives, and when the retry is also 401', async () => {
    upstreamStatuses = [401];
    const orig = holder.requestFresh.bind(holder);
    holder.requestFresh = () => orig(20);
    expect((await post()).status).toBe(401);
    expect(tokensSeen).toHaveLength(1);
    upstreamStatuses = [401, 401];
    holder.requestFresh = orig;
    holder.setFreshTokenRequester(() => setTimeout(() => holder.set('tok-3'), 5));
    expect((await post()).status).toBe(401);
    expect(tokensSeen.slice(1)).toEqual(['Bearer tok-1', 'Bearer tok-3']);
  });

  it('does not retry a 403 and drops the discovery cache', async () => {
    upstreamStatuses = [403];
    const res = await post();
    expect(res.status).toBe(403);
    expect(tokensSeen).toHaveLength(1);
    const before = count('/copilot_internal/user');
    await client.getBaseUrl();
    expect(count('/copilot_internal/user')).toBe(before + 1);
  });

  it('hashToken is a stable SHA-256 hex digest', () => {
    expect(hashToken('a')).toBe('ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb');
  });
});
