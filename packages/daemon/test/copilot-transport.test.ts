// The copilot-proxy transport: model-slot environment, resolveProfile output,
// proxy lifecycle (credentials, linger) and the proxy's GET /v1/models route.

import http from 'node:http';

import type { ProviderProfile } from '@sessionplane/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CapiModel } from '../src/copilot-capi.js';
import { GitHubCredentialHolder } from '../src/copilot-credential.js';
import { createCopilotProxy, type CopilotProxy, type CopilotProxyOptions } from '../src/copilot-proxy.js';
import {
  CopilotLaunchRefusal,
  CopilotTransport,
  claudeFamilyOf,
  copilotModelEnv,
  dashedModelId,
  listedModels,
} from '../src/copilot-transport.js';
import { resolveProfile } from '../src/provider-profile.js';

function model(id: string, enabled = true): CapiModel {
  return { id, displayName: id.toUpperCase(), policyState: enabled ? 'enabled' : 'disabled', enabled };
}

// Opus disabled; haiku-4.5 listed before haiku-5.5, sonnet-5 before sonnet-5.5.
const CATALOG: CapiModel[] = [
  model('claude-haiku-4.5'),
  model('claude-haiku-5.5'),
  model('claude-sonnet-5'),
  model('claude-sonnet-5.5'),
  model('claude-opus-5', false),
];

const COPILOT_PROFILE: ProviderProfile = {
  id: 'github-copilot',
  displayName: 'GitHub Copilot',
  baseUrl: '',
  harnesses: ['claude'],
  transport: 'copilot-proxy',
  catalog: [{ id: 'claude-sonnet-5.5', canonical: 'claude-sonnet-5.5' }],
  primaryModel: 'claude-sonnet-5.5',
  subagentModel: 'claude-haiku-4.5',
};

describe('model family parse and dashing', () => {
  it('reads the family from the token after claude', () => {
    expect(claudeFamilyOf('claude-sonnet-5.5')).toBe('sonnet');
    expect(claudeFamilyOf('claude-haiku-4.5-20251001')).toBe('haiku');
    expect(claudeFamilyOf('claude-3.5-sonnet')).toBe('sonnet');
    expect(claudeFamilyOf('claude-opus-5')).toBe('opus');
  });

  it('rejects ids that only contain a family name as a substring or are not Claude', () => {
    expect(claudeFamilyOf('claude-sonnetx-1')).toBeUndefined();
    expect(claudeFamilyOf('gpt-4o-sonnet')).toBeUndefined();
    expect(claudeFamilyOf('claude')).toBeUndefined();
  });

  it('turns dots into dashes', () => {
    expect(dashedModelId('claude-sonnet-5.5')).toBe('claude-sonnet-5-5');
    expect(dashedModelId('claude-sonnet-5')).toBe('claude-sonnet-5');
  });
});

describe('copilotModelEnv', () => {
  it('takes the first enabled model of each family in catalog order, dashed, and leaves a disabled family unset', () => {
    const env = copilotModelEnv(CATALOG, undefined, 'claude-sonnet-5.5');
    expect(env).toEqual({
      ANTHROPIC_DEFAULT_SONNET_MODEL: 'claude-sonnet-5',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'claude-haiku-4-5',
      ANTHROPIC_SMALL_FAST_MODEL: 'claude-haiku-4-5',
    });
    expect(env).not.toHaveProperty('ANTHROPIC_DEFAULT_OPUS_MODEL');
  });

  it('prefers the profile slot model over the catalog default', () => {
    const env = copilotModelEnv(CATALOG, { sonnet: 'claude-sonnet-5.5', haiku: 'claude-haiku-5.5', opus: 'claude-opus-6' }, undefined);
    expect(env['ANTHROPIC_DEFAULT_SONNET_MODEL']).toBe('claude-sonnet-5-5');
    expect(env['ANTHROPIC_DEFAULT_HAIKU_MODEL']).toBe('claude-haiku-5-5');
    expect(env['ANTHROPIC_DEFAULT_OPUS_MODEL']).toBe('claude-opus-6');
    expect(env['ANTHROPIC_SMALL_FAST_MODEL']).toBe('claude-haiku-5-5');
  });

  it('lets an explicit smallFast slot differ from the Haiku slot', () => {
    expect(copilotModelEnv(CATALOG, { smallFast: 'claude-sonnet-5.5' }, undefined)['ANTHROPIC_SMALL_FAST_MODEL']).toBe('claude-sonnet-5-5');
  });

  it('falls back to the primary model for small fast when no Haiku is enabled', () => {
    const noHaiku = CATALOG.filter((m) => claudeFamilyOf(m.id) !== 'haiku');
    const env = copilotModelEnv(noHaiku, undefined, 'claude-sonnet-5.5');
    expect(env['ANTHROPIC_SMALL_FAST_MODEL']).toBe('claude-sonnet-5-5');
    expect(env).not.toHaveProperty('ANTHROPIC_DEFAULT_HAIKU_MODEL');
  });

  it('ignores disabled models when picking defaults', () => {
    const env = copilotModelEnv([model('claude-haiku-4.5', false), model('claude-haiku-5.5')], undefined, undefined);
    expect(env['ANTHROPIC_DEFAULT_HAIKU_MODEL']).toBe('claude-haiku-5-5');
  });
});

describe('copilotModelEnv unavailable slot overrides', () => {
  it('falls back to the first enabled model of the family for a disabled override and logs it', () => {
    const logs: string[] = [];
    const env = copilotModelEnv(CATALOG, { opus: 'claude-opus-5', sonnet: 'claude-sonnet-5', haiku: 'claude-haiku-5.5' }, undefined, (m) => logs.push(m));
    expect(env['ANTHROPIC_DEFAULT_OPUS_MODEL']).toBeUndefined();
    expect(env['ANTHROPIC_DEFAULT_SONNET_MODEL']).toBe('claude-sonnet-5');
    expect(env['ANTHROPIC_DEFAULT_HAIKU_MODEL']).toBe('claude-haiku-5-5');
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain('claude-opus-5');
  });

  it('replaces a refused override, including one absent from the catalog', () => {
    const logs: string[] = [];
    const refused = [
      { id: 'claude-sonnet-5.5', unavailable: { code: 'model_not_available_for_integrator' } },
      { id: 'claude-haiku-9', unavailable: { code: 'model_not_available_for_integrator' } },
    ];
    const env = copilotModelEnv(CATALOG, { sonnet: 'claude-sonnet-5.5', haiku: 'claude-haiku-9', smallFast: 'claude-haiku-9' }, undefined, (m) => logs.push(m), refused);
    expect(env['ANTHROPIC_DEFAULT_SONNET_MODEL']).toBe('claude-sonnet-5');
    expect(env['ANTHROPIC_DEFAULT_HAIKU_MODEL']).toBe('claude-haiku-4-5');
    expect(env['ANTHROPIC_SMALL_FAST_MODEL']).toBe('claude-haiku-4-5');
    expect(logs).toHaveLength(3);
  });

  it('keeps an available override without logging', () => {
    const logs: string[] = [];
    const env = copilotModelEnv(CATALOG, { sonnet: 'claude-sonnet-5.5' }, undefined, (m) => logs.push(m));
    expect(env['ANTHROPIC_DEFAULT_SONNET_MODEL']).toBe('claude-sonnet-5-5');
    expect(logs).toEqual([]);
  });
});

describe('resolveProfile with the copilot-proxy transport', () => {
  const launch = { proxyUrl: 'http://127.0.0.1:4321', credential: 'cred-1', catalog: CATALOG };

  it('points the SDK at the proxy with a per-session credential and an empty API key', () => {
    const resolved = resolveProfile({
      harness: 'claude',
      profile: COPILOT_PROFILE,
      copilot: launch,
      secret: 'sk-must-not-be-used',
      ambient: { ANTHROPIC_API_KEY: 'sk-shell' },
    });
    expect(resolved.env).toEqual({
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:4321',
      ANTHROPIC_AUTH_TOKEN: 'cred-1',
      ANTHROPIC_API_KEY: '',
      ANTHROPIC_DEFAULT_SONNET_MODEL: 'claude-sonnet-5',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'claude-haiku-4-5',
      ANTHROPIC_SMALL_FAST_MODEL: 'claude-haiku-4-5',
      CLAUDE_CODE_SUBAGENT_MODEL: 'claude-haiku-4.5',
    });
    expect(resolved.primaryModel).toBe('claude-sonnet-5.5');
    expect(resolved.configOverrides).toEqual([]);
  });

  it('uses the stored slot models', () => {
    const resolved = resolveProfile({
      harness: 'claude',
      profile: { ...COPILOT_PROFILE, slotModels: { sonnet: 'claude-sonnet-5.5' } },
      copilot: launch,
    });
    expect(resolved.env['ANTHROPIC_DEFAULT_SONNET_MODEL']).toBe('claude-sonnet-5-5');
  });

  it('keeps session environment variables and the session primary override', () => {
    const resolved = resolveProfile({
      harness: 'claude',
      profile: COPILOT_PROFILE,
      copilot: launch,
      env: { HTTP_PROXY: 'http://corp' },
      primaryModel: 'claude-haiku-5.5',
    });
    expect(resolved.env['HTTP_PROXY']).toBe('http://corp');
    expect(resolved.primaryModel).toBe('claude-haiku-5.5');
  });

  it('refuses a launch without a prepared proxy and refuses the codex harness', () => {
    expect(() => resolveProfile({ harness: 'claude', profile: COPILOT_PROFILE })).toThrow(/prepared Copilot proxy launch/);
    expect(() => resolveProfile({ harness: 'codex', profile: COPILOT_PROFILE, copilot: launch })).toThrow(/only the claude harness/);
  });

  it('leaves other profiles unchanged', () => {
    const plain: ProviderProfile = { ...COPILOT_PROFILE, id: 'plain', baseUrl: 'https://x.example', credentialEnvVar: 'X_KEY' };
    delete plain.transport;
    const resolved = resolveProfile({ harness: 'claude', profile: plain, secret: 's' });
    expect(resolved.env).toEqual({ ANTHROPIC_BASE_URL: 'https://x.example', ANTHROPIC_AUTH_TOKEN: 's', ANTHROPIC_API_KEY: '', CLAUDE_CODE_SUBAGENT_MODEL: 'claude-haiku-4.5' });
  });
});

interface FakeProxy extends CopilotProxy {
  live: Map<string, string>;
  started: number;
  stopped: number;
  options: CopilotProxyOptions;
}

function fakeProxy(options: CopilotProxyOptions): FakeProxy {
  let n = 0;
  const live = new Map<string, string>();
  const proxy: FakeProxy = {
    live,
    started: 0,
    stopped: 0,
    options,
    async start() {
      proxy.started += 1;
      return 4321;
    },
    async stop() {
      proxy.stopped += 1;
      live.clear();
    },
    baseUrl: () => 'http://127.0.0.1:4321',
    issueCredential(sessionId) {
      const credential = `cred-${++n}`;
      live.set(credential, sessionId);
      return credential;
    },
    revokeCredential: (credential) => void live.delete(credential),
    revokeSession(sessionId) {
      for (const [credential, id] of live) if (id === sessionId) live.delete(credential);
    },
    getUsage: () => ({ requests: 0, inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, totalNanoAiu: 0 }),
  };
  return proxy;
}

function fakeService(opts: { token?: string; catalog?: () => Promise<CapiModel[]> } = {}) {
  const holder = new GitHubCredentialHolder();
  if (opts.token !== undefined) holder.set(opts.token);
  return {
    holder,
    client: { getCatalog: opts.catalog ?? (async () => CATALOG), upstream: () => ({ getBaseUrl: () => 'x', getToken: () => 't' }) },
  } as never;
}

describe('CopilotTransport lifecycle', () => {
  function build(service: ReturnType<typeof fakeService> | null = fakeService({ token: 't' })) {
    const proxies: FakeProxy[] = [];
    const timers: { fn: () => void; ms: number; cleared: boolean }[] = [];
    const transport = new CopilotTransport(service ?? undefined, {
      userAgent: 'ua',
      lingerMs: 5000,
      createProxy: (o) => {
        const p = fakeProxy(o);
        proxies.push(p);
        return p;
      },
      setTimer: (fn, ms) => {
        const t = { fn, ms, cleared: false };
        timers.push(t);
        return t as unknown as NodeJS.Timeout;
      },
      clearTimer: (t) => {
        (t as unknown as { cleared: boolean }).cleared = true;
      },
    });
    return { transport, proxies, timers };
  }

  it('starts the proxy once on first use and shares it', async () => {
    const { transport, proxies } = build();
    const [a, b] = await Promise.all([transport.prepare(), transport.prepare()]);
    expect(proxies).toHaveLength(1);
    expect(proxies[0]?.started).toBe(1);
    expect(a.proxyUrl).toBe('http://127.0.0.1:4321');
    expect(b.catalog).toEqual(CATALOG);
  });

  it('issues a credential per session and revokes the old one on reissue and release', async () => {
    const { transport, proxies } = build();
    await transport.prepare();
    const first = await transport.issue('s1');
    const other = await transport.issue('s2');
    const second = await transport.issue('s1');
    const proxy = proxies[0]!;
    expect(proxy.live.has(first)).toBe(false);
    expect(proxy.live.get(second)).toBe('s1');
    transport.release('s1');
    expect(proxy.live.has(second)).toBe(false);
    expect(proxy.live.get(other)).toBe('s2');
  });

  it('closes the proxy after the linger once the last session releases, and not before', async () => {
    const { transport, proxies, timers } = build();
    await transport.prepare();
    await transport.issue('s1');
    await transport.issue('s2');
    transport.release('s1');
    expect(timers.filter((t) => !t.cleared)).toHaveLength(0);
    transport.release('s2');
    const linger = timers.filter((t) => !t.cleared);
    expect(linger).toHaveLength(1);
    expect(linger[0]?.ms).toBe(5000);
    expect(proxies[0]?.stopped).toBe(0);
    linger[0]?.fn();
    await Promise.resolve();
    expect(proxies[0]?.stopped).toBe(1);
    expect(transport.isRunning()).toBe(false);
  });

  it('cancels the linger when a new launch arrives and restarts a closed proxy', async () => {
    const { transport, proxies, timers } = build();
    await transport.prepare();
    await transport.issue('s1');
    transport.release('s1');
    const pending = timers.find((t) => !t.cleared)!;
    await transport.prepare();
    await transport.issue('s2');
    expect(pending.cleared).toBe(true);
    pending.fn();
    await Promise.resolve();
    expect(proxies[0]?.stopped).toBe(0);
    transport.release('s2');
    timers.filter((t) => !t.cleared).at(-1)?.fn();
    await Promise.resolve();
    expect(proxies[0]?.stopped).toBe(1);
    await transport.prepare();
    expect(proxies).toHaveLength(2);
  });

  it('issue restarts a proxy the linger closed after prepare', async () => {
    const { transport, proxies, timers } = build();
    await transport.prepare();
    timers.filter((t) => !t.cleared).at(-1)?.fn();
    await Promise.resolve();
    await Promise.resolve();
    expect(transport.isRunning()).toBe(false);
    const credential = await transport.issue('s1');
    expect(proxies).toHaveLength(2);
    expect(proxies[1]?.live.get(credential)).toBe('s1');
  });

  it('dispose while the proxy is starting stops that proxy once the start resolves', async () => {
    const proxies: FakeProxy[] = [];
    let releaseStart: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { releaseStart = resolve; });
    const transport = new CopilotTransport(fakeService({ token: 't' }), {
      userAgent: 'ua',
      createProxy: (o) => {
        const p = fakeProxy(o);
        const start = p.start.bind(p);
        p.start = async () => { await gate; return start(); };
        proxies.push(p);
        return p;
      },
    });
    const preparing = transport.prepare().catch((e: unknown) => e);
    await vi.waitFor(() => expect(proxies).toHaveLength(1));
    const disposing = transport.dispose();
    releaseStart();
    await disposing;
    const outcome = await preparing;
    expect(outcome).toBeInstanceOf(Error);
    expect(proxies[0]?.stopped).toBe(1);
    expect(transport.isRunning()).toBe(false);
  });

  it('dispose closes the proxy and clears every credential', async () => {
    const { transport, proxies } = build();
    await transport.prepare();
    await transport.issue('s1');
    await transport.dispose();
    expect(proxies[0]?.stopped).toBe(1);
    expect(proxies[0]?.live.size).toBe(0);
  });

  it('the proxy model source lists enabled models in dashed form', async () => {
    const { transport, proxies } = build();
    await transport.prepare();
    expect(await proxies[0]?.options.models?.()).toEqual(listedModels(CATALOG));
    expect(listedModels(CATALOG).map((m) => m.id)).toEqual(['claude-haiku-4-5', 'claude-haiku-5-5', 'claude-sonnet-5', 'claude-sonnet-5-5']);
  });

  it('wires refusals to the client and passes usage through', async () => {
    const refused: string[] = [];
    const usages: string[] = [];
    const service = {
      holder: new GitHubCredentialHolder(),
      client: {
        getCatalog: async () => CATALOG,
        markRefused: (id: string, code: string) => refused.push(id + ':' + code),
        upstream: () => ({ getBaseUrl: () => 'x', getToken: () => 't' }),
      },
    };
    service.holder.set('t');
    const proxies: FakeProxy[] = [];
    const transport = new CopilotTransport(service as never, {
      userAgent: 'ua',
      onUsage: (sessionId, delta) => usages.push(`${sessionId}:${delta.credits}`),
      createProxy: (o) => {
        const p = fakeProxy(o);
        proxies.push(p);
        return p;
      },
    });
    await transport.prepare();
    proxies[0]!.options.onModelRefused?.('claude-sonnet-5', 'model_not_available_for_integrator');
    expect(refused).toEqual(['claude-sonnet-5:model_not_available_for_integrator']);
    proxies[0]!.options.onUsage?.('s9', { credits: 1.5, requests: 1, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 });
    expect(usages).toEqual(['s9:1.5']);
    await transport.dispose();
  });

  it('listedModels excludes unavailable models', () => {
    const catalog: CapiModel[] = [model('claude-haiku-4.5'), { ...model('claude-sonnet-5'), enabled: false, unavailable: { code: 'model_not_available_for_integrator' } }];
    expect(listedModels(catalog).map((m) => m.id)).toEqual(['claude-haiku-4-5']);
  });

  it('refuses with the flag off, naming the variable, before starting a proxy', async () => {
    const { transport, proxies } = build(null);
    await expect(transport.prepare()).rejects.toMatchObject({ kind: 'disabled', message: expect.stringContaining('SESSIONPLANE_COPILOT_INFERENCE=1') });
    expect(proxies).toHaveLength(0);
  });

  it('refuses without a token, naming the sign-in step', async () => {
    const { transport, proxies } = build(fakeService());
    await expect(transport.prepare()).rejects.toMatchObject({ kind: 'auth', message: expect.stringContaining('sign in to GitHub') });
    expect(proxies).toHaveLength(0);
  });

  it('refuses when discovery reports signed-out, no-copilot or unavailable', async () => {
    const { CopilotApiError } = await import('../src/copilot-capi.js');
    for (const [kind, text] of [['signed-out', /rejected the token/], ['no-copilot', /no Copilot plan/], ['unavailable', /could not be reached/]] as const) {
      const { transport, proxies } = build(
        fakeService({ token: 't', catalog: async () => { throw new CopilotApiError(kind, 'x', 401); } }),
      );
      const err = await transport.prepare().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(CopilotLaunchRefusal);
      expect((err as CopilotLaunchRefusal).kind).toBe(kind === 'unavailable' ? 'unavailable' : 'auth');
      expect((err as Error).message).toMatch(text);
      expect(proxies).toHaveLength(0);
    }
  });
});

describe('GET /v1/models on the real proxy', () => {
  let proxy: CopilotProxy | undefined;
  afterEach(async () => {
    await proxy?.stop();
    proxy = undefined;
  });

  async function get(path: string, bearer?: string): Promise<{ status: number; body: any }> {
    const url = new URL(proxy!.baseUrl());
    return new Promise((resolve, reject) => {
      const req = http.request(
        { host: url.hostname, port: url.port, path, method: 'GET', headers: bearer ? { authorization: `Bearer ${bearer}` } : {} },
        (res) => {
          let text = '';
          res.on('data', (c: Buffer) => (text += c));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(text) }));
        },
      );
      req.on('error', reject);
      req.end();
    });
  }

  it('lists enabled models in the Anthropic list shape for an authenticated caller', async () => {
    proxy = createCopilotProxy({
      upstream: { getBaseUrl: () => 'http://127.0.0.1:1', getToken: () => 't' },
      userAgent: 'ua',
      models: () => listedModels(CATALOG),
    });
    await proxy.start();
    const credential = proxy.issueCredential('s1');
    const { status, body } = await get('/v1/models', credential);
    expect(status).toBe(200);
    expect(body.has_more).toBe(false);
    expect(body.first_id).toBe('claude-haiku-4-5');
    expect(body.last_id).toBe('claude-sonnet-5-5');
    expect(body.data).toHaveLength(4);
    expect(body.data[0]).toEqual({ type: 'model', id: 'claude-haiku-4-5', display_name: 'CLAUDE-HAIKU-4.5', created_at: expect.any(String) });
    expect(body.data.map((m: { id: string }) => m.id)).not.toContain('claude-opus-5');
  });

  it('rejects a missing or revoked credential with 401', async () => {
    proxy = createCopilotProxy({ upstream: { getBaseUrl: () => 'x', getToken: () => 't' }, userAgent: 'ua', models: () => listedModels(CATALOG) });
    await proxy.start();
    expect((await get('/v1/models')).status).toBe(401);
    const credential = proxy.issueCredential('s1');
    proxy.revokeCredential(credential);
    expect((await get('/v1/models', credential)).status).toBe(401);
  });

  it('answers 502 when the model source fails or is absent', async () => {
    proxy = createCopilotProxy({ upstream: { getBaseUrl: () => 'x', getToken: () => 't' }, userAgent: 'ua', models: async () => { throw new Error('boom'); } });
    await proxy.start();
    const credential = proxy.issueCredential('s1');
    expect((await get('/v1/models', credential)).status).toBe(502);
  });
});
