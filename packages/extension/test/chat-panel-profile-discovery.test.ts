import { describe, expect, it } from 'vitest';

import { OPENROUTER_PRESET, type ModelCatalogEntry } from '@vsagent/protocol';

import { ChatPanels, type SessionProfileAccess } from '../src/chat-panel.js';
import { profileDefinedInWorkspace } from '../src/profile-preferences.js';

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
    const messages = modelMessages(posted);
    expect(messages).toHaveLength(2);
    expect(messages[1]!.models).toEqual([
      { value: 'vendor/big', displayName: 'Big', description: 'big', contextLength: 200000, pricing: { inputPerMillionTokens: 1, outputPerMillionTokens: 2 } },
      { value: 'vendor/small', displayName: 'vendor/small', description: 'small' },
    ]);
    expect(discoverCalls(calls)[0]!.params).toEqual({ profile: OPENROUTER_PRESET, credential: SECRET });
    expect(calls.some((c) => c.method === 'models.list')).toBe(false);
  });

  it('discovers for a cold session without consulting attach state', async () => {
    const { calls, post } = setup({ discover: async () => ({ catalog: DISCOVERED, source: 'cache' }) });
    await post();
    expect(discoverCalls(calls)).toHaveLength(1);
  });

  it('keeps the configured catalog when discovery throws or returns nothing', async () => {
    for (const discover of [async () => { throw new Error('down'); }, async () => ({ catalog: [], source: 'fallback' })]) {
      const { posted, post } = setup({ discover });
      await post();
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
    expect(modelMessages(posted)).toHaveLength(1);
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
    gate.resolve({ catalog: DISCOVERED, source: 'live' });
    await stale;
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

describe('profileDefinedInWorkspace', () => {
  const reader = (inspected: object) => ({ get: () => undefined, inspect: () => inspected }) as never;
  it('is true only when workspace or folder settings mention the profile', () => {
    expect(profileDefinedInWorkspace(reader({ globalValue: { p: {} } }), 'p')).toBe(false);
    expect(profileDefinedInWorkspace(reader({ workspaceValue: { p: {} } }), 'p')).toBe(true);
    expect(profileDefinedInWorkspace(reader({ workspaceFolderValue: { p: {} } }), 'p')).toBe(true);
    expect(profileDefinedInWorkspace(reader({ workspaceValue: { other: {} } }), 'p')).toBe(false);
  });
});
