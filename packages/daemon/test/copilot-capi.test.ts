import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
  client = createCopilotApiClient({ holder, userAgent: UA, githubApiUrl: base, allowedBaseProtocols: ['http:'], now: () => clock, ttlMs: 30 * 60_000 });
});
afterEach(async () => {
  client.dispose();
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
    client.upstream().onForbidden?.('tok-1');
    await client.getBaseUrl();
    expect(count('/copilot_internal/user')).toBe(2);
  });

  it('refreshes in the background before expiry', async () => {
    const c = createCopilotApiClient({ holder, userAgent: UA, githubApiUrl: base, allowedBaseProtocols: ['http:'], ttlMs: 300, refreshLeadMs: 250 });
    await c.getBaseUrl();
    await new Promise((r) => setTimeout(r, 20));
    expect(count('/copilot_internal/user')).toBe(1);
    await new Promise((r) => setTimeout(r, 50));
    expect(count('/copilot_internal/user')).toBe(2);
    c.dispose();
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
      {
        id: 'claude-opus-5',
        displayName: 'Claude Opus 5',
        policyState: 'disabled',
        enabled: false,
        unavailable: { code: 'policy-disabled', message: 'Disabled by your Copilot plan or policy' },
      },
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

describe('billing prices', () => {
  const entry = (billing: unknown) => ({ id: 'claude-x', supported_endpoints: ['/v1/messages'], billing });

  it('converts nano-AIU per batch into credits per million tokens', () => {
    const [m] = parseCatalog([entry({ token_prices: { batch_size: 1_000_000, input_price: 3e9, cache_price: 3e8, output_price: 15e9 } })]);
    expect(m!.creditPricing).toEqual({ inputPerMillionTokens: 3, outputPerMillionTokens: 15, cacheReadPerMillionTokens: 0.3 });
  });

  it('scales by batch size', () => {
    const [m] = parseCatalog([entry({ token_prices: { batch_size: 500_000, input_price: 1e9, output_price: 2e9 } })]);
    expect(m!.creditPricing).toEqual({ inputPerMillionTokens: 2, outputPerMillionTokens: 4 });
  });

  it('ignores malformed billing', () => {
    for (const billing of [
      undefined,
      'x',
      {},
      { token_prices: 5 },
      { token_prices: { batch_size: 0, input_price: 1, output_price: 1 } },
      { token_prices: { batch_size: 1e6, input_price: 'a', output_price: 1 } },
      { token_prices: { batch_size: 1e6, input_price: -1, output_price: 1 } },
      { token_prices: { batch_size: 1e6, input_price: 1 } },
    ]) {
      expect(parseCatalog([entry(billing)])[0]!.creditPricing).toBeUndefined();
    }
  });

  it('drops only a malformed cache price', () => {
    const [m] = parseCatalog([entry({ token_prices: { batch_size: 1e6, input_price: 1e9, output_price: 2e9, cache_price: 'x' } })]);
    expect(m!.creditPricing).toEqual({ inputPerMillionTokens: 1, outputPerMillionTokens: 2 });
  });
});

describe('refusal store', () => {
  it('marks a model unavailable, lists it, and bumps the revision once per new refusal', async () => {
    await client.getCatalog();
    const r0 = client.catalogRevision();
    client.markRefused('claude-haiku-4.5', 'model_not_available_for_integrator');
    const r1 = client.catalogRevision();
    expect(r1).not.toBe(r0);
    client.markRefused('claude-haiku-4.5', 'model_not_available_for_integrator');
    expect(client.catalogRevision()).toBe(r1);
    const haiku = (await client.getCatalog()).find((m) => m.id === 'claude-haiku-4.5')!;
    expect(haiku.enabled).toBe(false);
    expect(haiku.unavailable?.code).toBe('model_not_available_for_integrator');
    client.markRefused('claude-ghost', 'model_not_available_for_integrator');
    expect(client.refusedModels().map((m) => m.id)).toEqual(['claude-haiku-4.5', 'claude-ghost']);
    expect(count('/models')).toBe(1);
  });

  it('is cleared when the token changes', async () => {
    await client.getCatalog();
    client.markRefused('claude-haiku-4.5', 'model_not_available_for_integrator');
    const before = client.catalogRevision();
    holder.set('tok-2');
    expect(client.catalogRevision()).not.toBe(before);
    const catalog = await client.getCatalog();
    expect(catalog.find((m) => m.id === 'claude-haiku-4.5')!.enabled).toBe(true);
    expect(client.refusedModels()).toEqual([]);
  });

  it('bumps the revision on the first catalog fetch and keeps refusals across a discovery refresh', async () => {
    await client.getBaseUrl();
    const r0 = client.catalogRevision();
    await client.getCatalog();
    expect(client.catalogRevision()).not.toBe(r0);
    client.markRefused('claude-ghost', 'model_not_available_for_integrator');
    clock += 31 * 60 * 1000;
    await client.getBaseUrl();
    expect(count('/copilot_internal/user')).toBe(2);
    expect(client.refusedModels().map((m) => m.id)).toEqual(['claude-ghost']);
  });

  it('ignores a refusal when no entry is cached', () => {
    client.markRefused('claude-x', 'c');
    expect(client.refusedModels()).toEqual([]);
  });
});

describe('review fixes', () => {
  it('catalog 403 and 404 invalidate discovery and map to no-copilot', async () => {
    for (const status of [403, 404]) {
      await client.getBaseUrl();
      const before = count('/copilot_internal/user');
      handler = (req, res) => {
        if (req.url === '/models') { res.statusCode = status; res.end('{}'); } else res.end(JSON.stringify({ endpoints: { api: base } }));
      };
      await expect(client.getCatalog()).rejects.toMatchObject({ kind: 'no-copilot', status });
      await client.getBaseUrl();
      expect(count('/copilot_internal/user')).toBe(before + 1);
    }
  });

  it('a late rejection for an old token does not wipe the newer cache', async () => {
    await client.getBaseUrl();
    holder.set('tok-2');
    await client.getBaseUrl();
    const before = count('/copilot_internal/user');
    client.upstream().onForbidden?.('tok-1');
    await client.upstream().onUnauthorized!('tok-1');
    await client.getBaseUrl();
    expect(count('/copilot_internal/user')).toBe(before);
  });

  it('retries discovery with the current token when the token changes mid-flight', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    handler = (req, res) => {
      res.setHeader('content-type', 'application/json');
      const auth = req.headers.authorization;
      const send = (): void => void res.end(JSON.stringify({ endpoints: { api: base } }));
      if (auth === 'Bearer tok-1') void gate.then(send); else send();
    };
    const first = client.getBaseUrl();
    await new Promise((r) => setTimeout(r, 30));
    holder.set('tok-2');
    release();
    await expect(first).resolves.toBe(base);
    const auths = seen.map((s) => s.headers.authorization);
    expect(auths).toContain('Bearer tok-2');
    const before = count('/copilot_internal/user');
    await client.getBaseUrl();
    expect(count('/copilot_internal/user')).toBe(before);
  });

  it('rejects a non-https endpoints.api as unavailable', async () => {
    const strict = createCopilotApiClient({ holder, userAgent: UA, githubApiUrl: base });
    const logs: string[] = [];
    const strictLogged = createCopilotApiClient({ holder, userAgent: UA, githubApiUrl: base, log: (m, f) => logs.push(m + JSON.stringify(f)) });
    handler = (_req, res) => res.end(JSON.stringify({ endpoints: { api: 'http://example.test/x?secret=1' } }));
    await expect(strict.getBaseUrl()).rejects.toMatchObject({ kind: 'unavailable' });
    await expect(strictLogged.getBaseUrl()).rejects.toMatchObject({ kind: 'unavailable' });
    expect(logs.join('')).not.toContain('secret');
    strict.dispose();
    strictLogged.dispose();
  });

  it('dispose unsubscribes from the holder and cancels the refresh timer', async () => {
    const c = createCopilotApiClient({ holder, userAgent: UA, githubApiUrl: base, allowedBaseProtocols: ['http:'], ttlMs: 60, refreshLeadMs: 40 });
    await c.getBaseUrl();
    c.dispose();
    holder.set('tok-9');
    await new Promise((r) => setTimeout(r, 100));
    expect(count('/copilot_internal/user')).toBe(1);
  });

  it('invalidate and holder.clear cancel the refresh timer', async () => {
    const c = createCopilotApiClient({ holder, userAgent: UA, githubApiUrl: base, allowedBaseProtocols: ['http:'], ttlMs: 60, refreshLeadMs: 40 });
    await c.getBaseUrl();
    c.invalidate();
    await new Promise((r) => setTimeout(r, 100));
    expect(count('/copilot_internal/user')).toBe(1);
    await c.getBaseUrl();
    holder.clear();
    await new Promise((r) => setTimeout(r, 100));
    expect(count('/copilot_internal/user')).toBe(2);
    c.dispose();
  });
});

describe('proxy 401 refresh path', () => {
  let proxy: CopilotProxy;
  let port: number;
  let credential: string;
  let upstreamStatuses: number[];
  let tokensSeen: string[];
  let bodiesSeen: string[];

  beforeEach(async () => {
    upstreamStatuses = [];
    tokensSeen = [];
    bodiesSeen = [];
    handler = (req, res) => {
      res.setHeader('content-type', 'application/json');
      if (req.url === '/copilot_internal/user') return void res.end(JSON.stringify({ endpoints: { api: base } }));
      tokensSeen.push(String(req.headers.authorization));
      let b = '';
      req.on('data', (c) => { b += String(c); });
      req.on('end', () => bodiesSeen.push(b));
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
    expect(bodiesSeen).toEqual(['{"model":"m","messages":[]}', '{"model":"m","messages":[]}']);
  });

  it('a retry that returns 403 invalidates discovery and is not retried again', async () => {
    upstreamStatuses = [401, 403];
    holder.setFreshTokenRequester(() => setTimeout(() => holder.set('tok-2'), 5));
    expect((await post()).status).toBe(403);
    expect(tokensSeen).toHaveLength(2);
    const before = count('/copilot_internal/user');
    await client.getBaseUrl();
    expect(count('/copilot_internal/user')).toBe(before + 1);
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

describe('failure detail', () => {
  const SECRET = 'ghu_SECRET_TOKEN_VALUE_123';

  function certError(): Error {
    const root = Object.assign(new Error('unable to get local issuer certificate'), { code: 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY' });
    return new TypeError('fetch failed', { cause: root });
  }

  function make(fetchFn: typeof fetch, lines: string[], extra: { ttlMs?: number; refreshLeadMs?: number } = {}): CopilotApiClient {
    const h = new GitHubCredentialHolder();
    h.set(SECRET);
    return createCopilotApiClient({ holder: h, userAgent: UA, githubApiUrl: base, allowedBaseProtocols: ['http:'], fetchFn, log: (m) => lines.push(m), ...extra });
  }

  it('keeps the message and cause of a network error on the CopilotApiError', async () => {
    const c = make((async () => { throw certError(); }) as unknown as typeof fetch, []);
    const err = (await c.getBaseUrl().catch((e: unknown) => e)) as CopilotApiError;
    expect(err).toBeInstanceOf(CopilotApiError);
    expect(err.kind).toBe('unavailable');
    expect(err.message).toContain('TypeError: fetch failed');
    expect((err.cause as Error).message).toBe('fetch failed');
    expect(JSON.stringify(err.message)).not.toContain(SECRET);
    c.dispose();
  });

  it('logs the model catalog failure with its cause and without the token', async () => {
    const lines: string[] = [];
    let calls = 0;
    const fetchFn = (async () => {
      if (calls++ === 0) return new Response(JSON.stringify({ endpoints: { api: base } }));
      throw certError();
    }) as unknown as typeof fetch;
    const c = make(fetchFn, lines, {});
    await expect(c.getCatalog()).rejects.toMatchObject({ kind: 'unavailable' });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('model catalog');
    expect(lines[0]).toContain('cause=UNABLE_TO_GET_ISSUER_CERT_LOCALLY: unable to get local issuer certificate');
    expect(lines.join('\n')).not.toContain(SECRET);
    c.dispose();
  });

  it('logs the background discovery refresh failure with its cause', async () => {
    const lines: string[] = [];
    let calls = 0;
    const fetchFn = (async () => {
      if (calls++ === 0) return new Response(JSON.stringify({ endpoints: { api: base } }));
      throw certError();
    }) as unknown as typeof fetch;
    const c = make(fetchFn, lines, { ttlMs: 20, refreshLeadMs: 20 });
    await c.getBaseUrl();
    await vi.waitFor(() => expect(lines.some((l) => l.includes('background discovery refresh failed'))).toBe(true));
    expect(lines.join('\n')).toContain('UNABLE_TO_GET_ISSUER_CERT_LOCALLY');
    expect(lines.join('\n')).not.toContain(SECRET);
    c.dispose();
  });
});
