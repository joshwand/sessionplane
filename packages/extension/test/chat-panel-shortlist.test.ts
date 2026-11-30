import { describe, expect, it } from 'vitest';

import { OPENROUTER_PRESET, type ModelShortlistKey } from '@sessionplane/protocol';

import { ChatPanels, type SessionProfileAccess } from '../src/chat-panel.js';

const SESSION = 's1';
const SHORTLIST = { starred: ['a'], recents: ['b'] };
const tick = () => new Promise((r) => setTimeout(r, 0));

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

function setup(options: { capable?: boolean; profiled?: boolean; resolve?: SessionProfileAccess['resolve']; get?: (key: ModelShortlistKey) => Promise<unknown> } = {}) {
  const calls: { method: string; params: unknown }[] = [];
  const posted: Record<string, unknown>[] = [];
  const client = {
    call: async (method: string, params: unknown): Promise<unknown> => {
      calls.push({ method, params });
      if (method === 'daemon.status') return { capabilities: options.capable === false ? {} : { modelShortlist: { rpcVersion: 1 } } };
      if (method === 'models.list') return { models: [{ value: 'harness', displayName: 'Harness' }] };
      if (method === 'models.discover') return { catalog: [], source: 'fallback' };
      if (method === 'models.shortlist.get') return options.get ? options.get((params as { key: ModelShortlistKey }).key) : SHORTLIST;
      return { ok: true };
    },
  };
  const panel = { webview: { postMessage: (message: Record<string, unknown>) => posted.push(message) } };
  const access: SessionProfileAccess = {
    resolve: options.resolve ?? (async () => (options.profiled === true ? { profile: OPENROUTER_PRESET } : {})),
    credentialTrusted: () => false,
  };
  const panels = new ChatPanels({} as never, client as never, () => undefined, access);
  const internals = panels as unknown as {
    panels: Map<string, unknown>;
    sessionRoots: Map<string, string>;
    codexSessions: Set<string>;
    latestSessions: Map<string, unknown>;
    shortlistKeys: Map<string, unknown>;
    postModels(sessionId: string, panel: unknown): Promise<void>;
    onViewMessage(sessionId: string, panel: unknown, message: unknown): Promise<void>;
  };
  internals.panels.set(SESSION, panel);
  internals.sessionRoots.set(SESSION, '/workspace/project');
  return { calls, posted, panels, internals, panel, post: () => internals.postModels(SESSION, panel) };
}

const shortlistMessages = (posted: Record<string, unknown>[]) => posted.filter((m) => m.type === 'modelShortlist');
const getCalls = (calls: { method: string; params: unknown }[]) => calls.filter((c) => c.method === 'models.shortlist.get').map((c) => c.params);

describe('composer model shortlist', () => {
  it('posts the shortlist after models for an unprofiled session with the provider key', async () => {
    const { calls, posted, post } = setup();
    await post();
    await tick();
    expect(posted.map((m) => m.type)).toEqual(['models', 'modelShortlist']);
    expect(posted[1]!.shortlist).toEqual(SHORTLIST);
    expect(posted[1]!.key).toEqual({ provider: 'claude' });
    expect(getCalls(calls)).toEqual([{ key: { provider: 'claude' } }]);
  });

  it('uses the codex provider key for a codex session', async () => {
    const { calls, internals, post } = setup();
    internals.codexSessions.add(SESSION);
    await post();
    await tick();
    expect(getCalls(calls)).toEqual([{ key: { provider: 'codex' } }]);
  });

  it('posts the shortlist after models for a profiled session with the profile key', async () => {
    const { calls, posted, post } = setup({ profiled: true });
    await post();
    await tick();
    expect(posted.map((m) => m.type)).toEqual(['models', 'modelShortlist']);
    expect(getCalls(calls)).toEqual([{ key: { profileId: OPENROUTER_PRESET.id } }]);
  });

  it('posts nothing without the daemon capability', async () => {
    const { calls, posted, post } = setup({ capable: false });
    await post();
    await tick();
    expect(shortlistMessages(posted)).toHaveLength(0);
    expect(getCalls(calls)).toHaveLength(0);
  });

  it('discards a shortlist for a previous profile that lands after a switch', async () => {
    const gate = deferred<unknown>();
    let profiled = true;
    const { posted, post } = setup({
      resolve: async () => (profiled ? { profile: OPENROUTER_PRESET } : {}),
      get: (key) => ('profileId' in key ? gate.promise : Promise.resolve({ starred: ['provider-star'], recents: [] })),
    });
    await post();
    profiled = false;
    await post();
    await tick();
    gate.resolve({ starred: ['stale'], recents: [] });
    await tick();
    expect(shortlistMessages(posted).map((m) => m.shortlist)).toEqual([{ starred: ['provider-star'], recents: [] }]);
  });

  it('re-posts a change for the current key only', async () => {
    const { posted, panels, post } = setup();
    await post();
    await tick();
    const before = posted.length;
    panels.routeModelShortlistChanged({ provider: 'codex' }, { starred: ['x'], recents: [] });
    panels.routeModelShortlistChanged({ profileId: 'other' }, { starred: ['y'], recents: [] });
    expect(posted).toHaveLength(before);
    panels.routeModelShortlistChanged({ provider: 'claude' }, { starred: ['z'], recents: [] });
    expect(posted.slice(before)).toEqual([{ type: 'modelShortlist', key: { provider: 'claude' }, shortlist: { starred: ['z'], recents: [] } }]);
  });

  it('forwards a star toggle with the current key and ignores malformed ones', async () => {
    const { calls, internals, panel, post } = setup({ profiled: true });
    await post();
    await tick();
    await internals.onViewMessage(SESSION, panel, { type: 'toggleModelStar', modelId: 'm1', starred: true });
    await internals.onViewMessage(SESSION, panel, { type: 'toggleModelStar', modelId: '', starred: true });
    await internals.onViewMessage(SESSION, panel, { type: 'toggleModelStar', modelId: 'm2', starred: 'yes' });
    expect(calls.filter((c) => c.method === 'models.shortlist.star').map((c) => c.params)).toEqual([
      { key: { profileId: OPENROUTER_PRESET.id }, modelId: 'm1', starred: true },
    ]);
  });

  it('ignores a star toggle without the capability', async () => {
    const { calls, internals, panel, post } = setup({ capable: false });
    await post();
    await internals.onViewMessage(SESSION, panel, { type: 'toggleModelStar', modelId: 'm1', starred: true });
    expect(calls.some((c) => c.method === 'models.shortlist.star')).toBe(false);
  });

  it('keeps the profile key when a slow unprofiled list resolves after a profile switch', async () => {
    const gate = deferred<unknown>();
    let profiled = false;
    const slow = setup({ resolve: async () => (profiled ? { profile: OPENROUTER_PRESET } : {}) });
    const clientRef = (slow.panels as unknown as { client: { call: (m: string, p: unknown) => Promise<unknown> } }).client;
    const baseCall = clientRef.call;
    clientRef.call = (m, p) => (m === 'models.list' ? gate.promise : baseCall(m, p));
    const first = slow.post();
    await tick();
    profiled = true;
    await slow.post();
    await tick();
    gate.resolve({ models: [] });
    await first;
    await tick();
    expect(slow.internals.shortlistKeys.get(SESSION)).toEqual({ profileId: OPENROUTER_PRESET.id });
    expect(slow.posted.filter((m) => m.type === 'models')).toHaveLength(1);
  });

  it('leaks no key when the panel closes during models.list', async () => {
    const gate = deferred<unknown>();
    const { internals, panels, posted, post } = setup();
    const clientRef = (panels as unknown as { client: { call: (m: string, p: unknown) => Promise<unknown> } }).client;
    const baseCall = clientRef.call;
    clientRef.call = (m, p) => (m === 'models.list' ? gate.promise : baseCall(m, p));
    const pending = post();
    await tick();
    internals.panels.delete(SESSION);
    gate.resolve({ models: [] });
    await pending;
    await tick();
    expect(internals.shortlistKeys.has(SESSION)).toBe(false);
    expect(posted).toHaveLength(0);
  });

  it('uses the recorded profile id when the profile did not resolve', async () => {
    const { calls, internals, post } = setup();
    internals.latestSessions.set(SESSION, { sessionId: SESSION, activeProfileId: 'deleted-profile' });
    await post();
    await tick();
    expect(getCalls(calls)).toEqual([{ key: { profileId: 'deleted-profile' } }]);
  });

  it('drops a toggle when the key changed while checking the capability', async () => {
    const { calls, internals, panel, post } = setup();
    await post();
    await tick();
    const pending = internals.onViewMessage(SESSION, panel, { type: 'toggleModelStar', modelId: 'm', starred: true });
    internals.shortlistKeys.set(SESSION, { profileId: 'switched' });
    await pending;
    expect(calls.some((c) => c.method === 'models.shortlist.star')).toBe(false);
  });

  it('asks for the daemon capability once per connection and rejects oversized model ids', async () => {
    const { calls, internals, panel, panels, post } = setup();
    await post();
    await tick();
    await internals.onViewMessage(SESSION, panel, { type: 'toggleModelStar', modelId: 'm', starred: true });
    await internals.onViewMessage(SESSION, panel, { type: 'toggleModelStar', modelId: 'x'.repeat(513), starred: true });
    expect(calls.filter((c) => c.method === 'daemon.status')).toHaveLength(1);
    expect(calls.filter((c) => c.method === 'models.shortlist.star')).toHaveLength(1);
    panels.resubscribeAll();
    await tick();
    await post();
    await tick();
    expect(calls.filter((c) => c.method === 'daemon.status').length).toBeGreaterThan(1);
  });
});
