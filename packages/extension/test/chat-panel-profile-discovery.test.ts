import { describe, expect, it } from 'vitest';

import { COPILOT_INFERENCE_PRESET, OPENROUTER_PRESET, type ModelCatalogEntry } from '@sessionplane/protocol';

import { ChatPanels, type SessionProfileAccess } from '../src/chat-panel.js';
import { workspaceDefinesNoProfiles } from '../src/profile-preferences.js';

const SESSION = 's1';
const SECRET = 'stored-secret';
const DISCOVERED: ModelCatalogEntry[] = [
  { id: 'vendor/big', canonical: 'big', displayName: 'Big', contextLength: 200000, pricing: { inputPerMillionTokens: 1, outputPerMillionTokens: 2 } },
  { id: 'vendor/small', canonical: 'small' },
];

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

async function waitFor(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200 && !condition(); attempt += 1) await tick();
  expect(condition()).toBe(true);
}

function setup(options: {
  discover?: (params: unknown) => Promise<unknown>;
  access?: Partial<SessionProfileAccess>;
  profiled?: boolean;
}) {
  const calls: { method: string; params: unknown }[] = [];
  const posted: Record<string, unknown>[] = [];
  const client = {
    call: async (method: string, params: unknown): Promise<unknown> => {
      calls.push({ method, params });
      if (method === 'models.discover') return options.discover!(params);
      if (method === 'models.list') return { models: [{ value: 'harness', displayName: 'Harness' }] };
      return { ok: true };
    },
  };
  const panel = { webview: { postMessage: (message: Record<string, unknown>) => posted.push(message) } };
  const access: SessionProfileAccess = {
    resolve: async () => (options.profiled === false ? {} : { profile: OPENROUTER_PRESET, profileSecret: SECRET }),
    credentialTrusted: () => true,
    ...options.access,
  };
  const panels = new ChatPanels({} as never, client as never, () => undefined, access);
  const internals = panels as unknown as {
    panels: Map<string, unknown>;
    sessionRoots: Map<string, string>;
    postModels(sessionId: string, panel: unknown): Promise<void>;
  };
  internals.panels.set(SESSION, panel);
  internals.sessionRoots.set(SESSION, '/workspace/project');
  return { calls, posted, internals, post: () => internals.postModels(SESSION, panel) };
}

const modelMessages = (posted: Record<string, unknown>[]) => posted.filter((m) => m.type === 'models');
const discoverCalls = (calls: { method: string }[]) => calls.filter((c) => c.method === 'models.discover');

describe('composer catalog for a profiled session', () => {
  it('posts the configured catalog, then the discovered one with metadata and the stored credential', async () => {
    const gate = deferred<unknown>();
    const { calls, posted, post } = setup({ discover: () => gate.promise });
    const pending = post();
    await tick();
    expect(modelMessages(posted)).toHaveLength(1);
    gate.resolve({ catalog: DISCOVERED, source: 'live' });
    await pending;
    await waitFor(() => modelMessages(posted).length === 2);
    const messages = modelMessages(posted);
    expect(messages[1]!.models).toEqual([
      { value: 'vendor/big', displayName: 'Big', description: 'big', contextLength: 200000, pricing: { inputPerMillionTokens: 1, outputPerMillionTokens: 2 } },
      { value: 'vendor/small', displayName: 'vendor/small', description: 'small' },
    ]);
    expect(discoverCalls(calls)[0]!.params).toEqual({ profile: OPENROUTER_PRESET, credential: SECRET });
    expect(calls.some((c) => c.method === 'models.list')).toBe(false);
  });

  const CREDIT_PRICING = { inputPerMillionTokens: 1, outputPerMillionTokens: 5, credits: { inputPerMillionTokens: 100, outputPerMillionTokens: 500 } };
  it('passes unavailable and credit pricing through to the composer rows', async () => {
    const catalog: ModelCatalogEntry[] = [
      { id: 'm1', canonical: 'm1', pricing: CREDIT_PRICING },
      { id: 'm2', canonical: 'm2', unavailable: { code: 'plan', message: 'Needs Pro' } },
    ];
    const { posted, post } = setup({ discover: async () => ({ catalog, source: 'live' }) });
    await post();
    await waitFor(() => modelMessages(posted).length === 2);
    expect(modelMessages(posted)[1]!.models).toEqual([
      { value: 'm1', displayName: 'm1', description: 'm1', pricing: CREDIT_PRICING },
      { value: 'm2', displayName: 'm2', description: 'm2', unavailable: { code: 'plan', message: 'Needs Pro' } },
    ]);
  });

  it('discovers for the Copilot profile without a credential', async () => {
    const { calls, posted, post } = setup({
      discover: async () => ({ catalog: [{ id: 'gpt', canonical: 'gpt', unavailable: { code: 'plan' } }], source: 'live' }),
      access: { resolve: async () => ({ profile: COPILOT_INFERENCE_PRESET }) },
    });
    await post();
    await waitFor(() => discoverCalls(calls).length === 1);
    expect(discoverCalls(calls)[0]!.params).toEqual({ profile: COPILOT_INFERENCE_PRESET });
    await waitFor(() => modelMessages(posted).length === 2);
    expect((modelMessages(posted)[1]!.models as { unavailable?: unknown }[])[0]!.unavailable).toEqual({ code: 'plan' });
  });

  it('discovers for a cold session without consulting attach state', async () => {
    const { calls, post } = setup({ discover: async () => ({ catalog: DISCOVERED, source: 'cache' }) });
    await post();
    await waitFor(() => discoverCalls(calls).length === 1);
  });

  it('keeps the configured catalog when discovery throws or returns nothing', async () => {
    for (const discover of [async () => { throw new Error('down'); }, async () => ({ catalog: [], source: 'fallback' })]) {
      const { calls, posted, post } = setup({ discover });
      await post();
      await waitFor(() => discoverCalls(calls).length === 1);
      await tick();
      const messages = modelMessages(posted);
      expect(messages).toHaveLength(1);
      expect((messages[0]!.models as unknown[]).length).toBe(OPENROUTER_PRESET.catalog.length);
    }
  });

  it('skips discovery entirely when the profile is untrusted and posts only the configured catalog', async () => {
    const { calls, posted, post } = setup({
      discover: async () => ({ catalog: DISCOVERED, source: 'live' }),
      access: { credentialTrusted: () => false },
    });
    await post();
    expect(discoverCalls(calls)).toHaveLength(0);
    const messages = modelMessages(posted);
    expect(messages).toHaveLength(1);
    expect((messages[0]!.models as unknown[]).length).toBe(OPENROUTER_PRESET.catalog.length);
  });

  it('discards a result arriving after the panel closed', async () => {
    const gate = deferred<unknown>();
    const { posted, internals, post } = setup({ discover: () => gate.promise });
    const pending = post();
    await tick();
    internals.panels.delete(SESSION);
    gate.resolve({ catalog: DISCOVERED, source: 'live' });
    await pending;
    await tick();
    expect(modelMessages(posted)).toHaveLength(1);
  });

  it('does not discover when credentialTrusted is absent', async () => {
    const { calls, posted, post } = setup({
      discover: async () => ({ catalog: DISCOVERED, source: 'live' }),
      access: { credentialTrusted: undefined },
    });
    await post();
    await tick();
    expect(discoverCalls(calls)).toHaveLength(0);
    expect(modelMessages(posted)).toHaveLength(1);
  });

  it('resolves before discovery completes', async () => {
    const gate = deferred<unknown>();
    const { posted, post } = setup({ discover: () => gate.promise });
    await post();
    expect(modelMessages(posted)).toHaveLength(1);
    gate.resolve({ catalog: DISCOVERED, source: 'live' });
    await waitFor(() => modelMessages(posted).length === 2);
  });

  it('skips the configured catalog when a slow resolve is superseded by a newer request', async () => {
    const slow = deferred<{ profile: typeof OPENROUTER_PRESET; profileSecret: string }>();
    let first = true;
    const { posted, post } = setup({
      discover: async () => ({ catalog: [{ id: 'new', canonical: 'new' }], source: 'live' }),
      access: {
        resolve: () => {
          if (first) { first = false; return slow.promise; }
          return Promise.resolve({ profile: OPENROUTER_PRESET, profileSecret: SECRET });
        },
      },
    });
    const stale = post();
    await post();
    await waitFor(() => modelMessages(posted).length === 2);
    slow.resolve({ profile: OPENROUTER_PRESET, profileSecret: SECRET });
    await stale;
    await tick();
    const messages = modelMessages(posted);
    expect(messages).toHaveLength(2);
    expect((messages[1]!.models as { value: string }[]).map((r) => r.value)).toEqual(['new']);
  });

  it('discards a result superseded by a newer request', async () => {
    const gate = deferred<unknown>();
    let first = true;
    const { posted, post } = setup({
      discover: () => {
        if (first) { first = false; return gate.promise; }
        return Promise.resolve({ catalog: [{ id: 'new', canonical: 'new' }], source: 'live' });
      },
    });
    const stale = post();
    await tick();
    await post();
    await waitFor(() => modelMessages(posted).length === 3);
    gate.resolve({ catalog: DISCOVERED, source: 'live' });
    await stale;
    await tick();
    const rows = modelMessages(posted).map((m) => (m.models as { value: string }[]).map((r) => r.value));
    expect(rows.flat()).not.toContain('vendor/big');
    expect(rows[rows.length - 1]).toEqual(['new']);
  });

  it('keeps unprofiled sessions on models.list without discovery', async () => {
    const { calls, posted, post } = setup({ profiled: false, discover: async () => ({ catalog: DISCOVERED, source: 'live' }) });
    await post();
    expect(discoverCalls(calls)).toHaveLength(0);
    expect(modelMessages(posted)[0]!.models).toEqual([{ value: 'harness', displayName: 'Harness' }]);
  });
});

describe('workspaceDefinesNoProfiles', () => {
  const reader = (inspected: object) => ({ get: () => undefined, inspect: () => inspected }) as never;
  it('is true only when workspace and folder values are absent or empty', () => {
    expect(workspaceDefinesNoProfiles(reader({}))).toBe(true);
    expect(workspaceDefinesNoProfiles(reader({ globalValue: { p: {} } }))).toBe(true);
    expect(workspaceDefinesNoProfiles(reader({ workspaceValue: {}, workspaceFolderValue: {} }))).toBe(true);
    expect(workspaceDefinesNoProfiles(reader({ workspaceValue: { p: {} } }))).toBe(false);
    expect(workspaceDefinesNoProfiles(reader({ workspaceFolderValue: { p: {} } }))).toBe(false);
    expect(workspaceDefinesNoProfiles(reader({ workspaceValue: { ' p ': {} } }))).toBe(false);
    expect(workspaceDefinesNoProfiles(reader({ workspaceValue: { other: {} } }))).toBe(false);
    expect(workspaceDefinesNoProfiles(reader({ workspaceValue: 'junk' }))).toBe(false);
  });
});

describe('switching profile reloads the composer catalog', () => {
  const profileA = { ...OPENROUTER_PRESET, id: 'a', catalog: [{ id: 'a/cfg', canonical: 'acfg' }] };
  const profileB = { ...OPENROUTER_PRESET, id: 'b', catalog: [{ id: 'b/cfg', canonical: 'bcfg' }] };
  const values = (message: Record<string, unknown>) => (message.models as { value: string }[]).map((r) => r.value);

  it('posts the new profile configured then discovered catalog and drops the old profile result', async () => {
    const gateA = deferred<unknown>();
    let current: typeof profileA | undefined = profileA;
    const { calls, posted, internals } = setup({
      discover: (params) =>
        (params as { profile: { id: string } }).profile.id === 'a'
          ? gateA.promise
          : Promise.resolve({ catalog: [{ id: 'b/live', canonical: 'blive' }], source: 'live' }),
      access: {
        resolve: async () => ({ profile: current, profileSecret: SECRET }),
        setProfile: async () => {
          current = profileB;
          return { ok: true, profile: profileB, profileSecret: SECRET };
        },
        persistProfile: async () => undefined,
        options: async () => ({ profiles: [], currentProfileId: 'b' }),
      } as Partial<SessionProfileAccess>,
    });
    const panel = internals.panels.get(SESSION);
    (internals as unknown as { resumed: Set<string> }).resumed.add(SESSION);
    await internals.postModels(SESSION, panel);
    await waitFor(() => discoverCalls(calls).length === 1);

    const client = (internals as unknown as { client: { call: (m: string, p: unknown) => Promise<unknown> } }).client;
    const original = client.call;
    client.call = async (method, params) =>
      method === 'profiles.set'
        ? { session: { sessionId: SESSION, provider: 'claude', project: { rootPath: '/p' } } }
        : original(method, params);
    await (internals as unknown as {
      onViewMessage(sessionId: string, panel: unknown, message: unknown): Promise<void>;
    }).onViewMessage(SESSION, panel, { type: 'setProfile', profileId: 'b' });
    await waitFor(() => modelMessages(posted).length === 3);

    gateA.resolve({ catalog: [{ id: 'a/live', canonical: 'alive' }], source: 'live' });
    await tick();
    const rows = modelMessages(posted).map(values);
    expect(rows).toEqual([['a/cfg'], ['b/cfg'], ['b/live']]);
  });

  it('uses models.list when switching to unprofiled', async () => {
    let current: typeof profileA | undefined = profileA;
    const { calls, posted, internals } = setup({
      discover: async () => ({ catalog: DISCOVERED, source: 'live' }),
      access: {
        resolve: async () => ({ ...(current === undefined ? {} : { profile: current }) }),
        setProfile: async () => {
          current = undefined;
          return { ok: true };
        },
        persistProfile: async () => undefined,
        options: async () => ({ profiles: [], currentProfileId: null }),
      } as Partial<SessionProfileAccess>,
    });
    const panel = internals.panels.get(SESSION);
    (internals as unknown as { resumed: Set<string> }).resumed.add(SESSION);
    const client = (internals as unknown as { client: { call: (m: string, p: unknown) => Promise<unknown> } }).client;
    const original = client.call;
    client.call = async (method, params) =>
      method === 'profiles.set'
        ? { session: { sessionId: SESSION, provider: 'claude', project: { rootPath: '/p' } } }
        : original(method, params);
    await (internals as unknown as {
      onViewMessage(sessionId: string, panel: unknown, message: unknown): Promise<void>;
    }).onViewMessage(SESSION, panel, { type: 'setProfile', profileId: null });
    expect(calls.some((c) => c.method === 'models.list')).toBe(true);
    expect(modelMessages(posted)[0]!.models).toEqual([{ value: 'harness', displayName: 'Harness' }]);
  });
});
