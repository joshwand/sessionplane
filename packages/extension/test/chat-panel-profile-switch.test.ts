// Extension-host half of the composer's live provider-profile switch
// (TASK-31.7 AC1/AC8): setProfile resolves the pick through SessionProfileAccess,
// calls the daemon's profiles.set, persists (or clears) the session-to-profile
// mapping only on success, and reverts the composer's picker to the session's
// actual current profile on any refusal.

import { describe, expect, it } from 'vitest';

import { OPENROUTER_PRESET, RpcErrorCodes } from '@sessionplane/protocol';

import { ChatPanels, type ComposerProfileOption, type SetProfileResolution } from '../src/chat-panel.js';
import { DaemonRpcError } from '../src/daemon-client.js';

interface RecordedCall {
  method: string;
  params: unknown;
}

interface FakeSessionProfileAccess {
  resolve: () => Promise<undefined>;
  options: (session: unknown) => Promise<{ profiles: ComposerProfileOption[]; currentProfileId: string | null }>;
  setProfile: (sessionId: string, profileId: string | null, provider: string) => Promise<SetProfileResolution>;
  persistProfile: (sessionId: string, profileId: string | null) => Promise<void>;
  persistCalls: { sessionId: string; profileId: string | null }[];
  setProfileCalls: { sessionId: string; profileId: string | null; provider: string }[];
}

function fakeAccess(setProfileResult: SetProfileResolution): FakeSessionProfileAccess {
  const persistCalls: { sessionId: string; profileId: string | null }[] = [];
  const setProfileCalls: { sessionId: string; profileId: string | null; provider: string }[] = [];
  return {
    resolve: async () => undefined,
    options: async () => ({ profiles: [{ id: null, label: "CLI's own auth" }], currentProfileId: null }),
    setProfile: async (sessionId, profileId, provider) => {
      setProfileCalls.push({ sessionId, profileId, provider });
      return setProfileResult;
    },
    persistProfile: async (sessionId, profileId) => {
      persistCalls.push({ sessionId, profileId });
    },
    persistCalls,
    setProfileCalls,
  };
}

function harness(
  access: FakeSessionProfileAccess,
  answer: (method: string, params: unknown) => unknown,
) {
  const calls: RecordedCall[] = [];
  const posted: Record<string, unknown>[] = [];
  const client = {
    call: async (method: string, params: unknown): Promise<unknown> => {
      calls.push({ method, params });
      const result = answer(method, params);
      if (result instanceof Error) throw result;
      return result;
    },
  };
  const panel = {
    webview: { postMessage: async (message: Record<string, unknown>) => posted.push(message) },
  };
  const panels = new ChatPanels({} as never, client as never, () => undefined, access as never);
  // Registers the panel so `stillOpen` (which every post-switch repost is
  // guarded by) sees it as the live one for 's1', and marks the session
  // already resumed so onViewMessage's ensureResumed is a no-op that does
  // not add an unrelated sessions.resume call to `calls`.
  (panels as unknown as { panels: Map<string, unknown> }).panels.set('s1', panel);
  (panels as unknown as { resumed: Set<string> }).resumed.add('s1');
  return { panels, calls, posted, panel };
}

function setProfile(
  panels: ChatPanels,
  panel: unknown,
  profileId: string | null,
): Promise<void> {
  return (
    panels as unknown as {
      onViewMessage: (sessionId: string, panel: unknown, message: unknown) => Promise<void>;
    }
  ).onViewMessage('s1', panel, { type: 'setProfile', profileId });
}

describe('ChatPanels setProfile handling', () => {
  it('resolves the pick, calls profiles.set with the resolved profile and secret, and persists on success', async () => {
    const access = fakeAccess({ ok: true, profile: OPENROUTER_PRESET, profileSecret: 'super-secret' });
    const { panels, calls, panel } = harness(access, (method) =>
      method === 'profiles.set'
        ? { session: { sessionId: 's1', provider: 'claude', activeProfileId: 'openrouter', title: '', status: 'idle', liveness: 'attached', lastActivityAt: '', transcriptPath: '', project: { rootPath: '/p' } } }
        : { ok: true },
    );

    await setProfile(panels, panel, 'openrouter');

    expect(access.setProfileCalls).toEqual([{ sessionId: 's1', profileId: 'openrouter', provider: 'claude' }]);
    expect(calls).toContainEqual({
      method: 'profiles.set',
      params: { sessionId: 's1', profile: OPENROUTER_PRESET, profileSecret: 'super-secret' },
    });
    expect(access.persistCalls).toEqual([{ sessionId: 's1', profileId: 'openrouter' }]);
  });

  it('omits profile/profileSecret from profiles.set and clears the mapping when switching to unprofiled', async () => {
    const access = fakeAccess({ ok: true });
    const { panels, calls, panel } = harness(access, (method) =>
      method === 'profiles.set'
        ? { session: { sessionId: 's1', provider: 'claude', title: '', status: 'idle', liveness: 'attached', lastActivityAt: '', transcriptPath: '', project: { rootPath: '/p' } } }
        : { ok: true },
    );

    await setProfile(panels, panel, null);

    expect(access.setProfileCalls).toEqual([{ sessionId: 's1', profileId: null, provider: 'claude' }]);
    expect(calls).toContainEqual({ method: 'profiles.set', params: { sessionId: 's1' } });
    expect(access.persistCalls).toEqual([{ sessionId: 's1', profileId: null }]);
  });

  it('never calls profiles.set or persists when the resolution itself refuses, and reverts to the current profile', async () => {
    const access = fakeAccess({ ok: false, error: "provider profile 'ghost' is not available in this project's settings" });
    const { panels, calls, posted, panel } = harness(access, (method) =>
      method === 'sessions.list'
        ? [{ sessionId: 's1', provider: 'claude', activeProfileId: 'anthropic', title: '', status: 'idle', liveness: 'attached', lastActivityAt: '', transcriptPath: '', project: { rootPath: '/p' } }]
        : { ok: true },
    );
    access.options = async (session: unknown) => ({
      profiles: [{ id: null, label: "CLI's own auth" }, { id: 'anthropic', label: 'Anthropic API' }],
      currentProfileId: (session as { activeProfileId?: string }).activeProfileId ?? null,
    });

    await setProfile(panels, panel, 'ghost');

    expect(calls.some((c) => c.method === 'profiles.set')).toBe(false);
    expect(access.persistCalls).toEqual([]);
    expect(posted).toContainEqual(
      expect.objectContaining({ type: 'error', message: expect.stringContaining('ghost') }),
    );
    expect(posted).toContainEqual({
      type: 'profiles',
      profiles: [{ id: null, label: "CLI's own auth" }, { id: 'anthropic', label: 'Anthropic API' }],
      currentProfileId: 'anthropic',
    });
  });

  it('surfaces a daemon SessionNotIdle refusal as a clear message and reverts the picker', async () => {
    const access = fakeAccess({ ok: true, profile: OPENROUTER_PRESET, profileSecret: 'super-secret' });
    const refusal = new DaemonRpcError(
      RpcErrorCodes.SessionNotIdle,
      'session s1 cannot switch provider profile while the runner is not idle',
    );
    const { panels, posted, panel } = harness(access, (method) =>
      method === 'profiles.set'
        ? refusal
        : method === 'sessions.list'
          ? [{ sessionId: 's1', provider: 'claude', activeProfileId: 'anthropic', title: '', status: 'busy', liveness: 'attached', lastActivityAt: '', transcriptPath: '', project: { rootPath: '/p' } }]
          : { ok: true },
    );

    await setProfile(panels, panel, 'openrouter');

    expect(posted).toContainEqual(
      expect.objectContaining({
        type: 'error',
        message: expect.stringContaining('runner is not idle'),
      }),
    );
    expect(access.persistCalls).toEqual([]);
    // The secret supplied for the attempted (refused) switch must never
    // reach anything the extension posts back to the webview.
    expect(JSON.stringify(posted)).not.toContain('super-secret');
  });

  it('never posts or persists the resolved secret on a successful switch', async () => {
    const access = fakeAccess({ ok: true, profile: OPENROUTER_PRESET, profileSecret: 'super-secret' });
    const { panels, posted, panel } = harness(access, (method) =>
      method === 'profiles.set'
        ? { session: { sessionId: 's1', provider: 'claude', activeProfileId: 'openrouter', title: '', status: 'idle', liveness: 'attached', lastActivityAt: '', transcriptPath: '', project: { rootPath: '/p' } } }
        : { ok: true },
    );

    await setProfile(panels, panel, 'openrouter');

    expect(JSON.stringify(posted)).not.toContain('super-secret');
    expect(access.persistCalls).toEqual([{ sessionId: 's1', profileId: 'openrouter' }]);
  });

  // TASK-31.9: after a resumed runner errors or exits, the daemon detaches it
  // (packages/daemon/src/server.ts ~4382) but this panel's `resumed` set does
  // not know until something tells it. Before the fix, `setProfile` called
  // `ensureResumed` (a no-op, since `resumed` still says yes), then
  // `profiles.set` failed NotAttached, and the whole switch was reported as a
  // failure even though nothing about the pick was wrong.
  it('retries the profile switch once after profiles.set reports NotAttached for a stale resumed runner', async () => {
    const access = fakeAccess({ ok: true, profile: OPENROUTER_PRESET, profileSecret: 'super-secret' });
    const notAttached = new DaemonRpcError(RpcErrorCodes.NotAttached, 'session s1 has no runner; resume first');
    let profileSetCalls = 0;
    const { panels, calls, posted, panel } = harness(access, (method) => {
      if (method === 'profiles.set') {
        profileSetCalls += 1;
        if (profileSetCalls === 1) return notAttached;
        return {
          session: {
            sessionId: 's1',
            provider: 'claude',
            activeProfileId: 'openrouter',
            title: '',
            status: 'idle',
            liveness: 'attached',
            lastActivityAt: '',
            transcriptPath: '',
            project: { rootPath: '/p' },
          },
        };
      }
      return { ok: true };
    });

    await setProfile(panels, panel, 'openrouter');

    expect(profileSetCalls).toBe(2);
    expect(calls.some((c) => c.method === 'sessions.resume')).toBe(true);
    expect(access.persistCalls).toEqual([{ sessionId: 's1', profileId: 'openrouter' }]);
    expect(posted.some((message) => message['type'] === 'error')).toBe(false);
  });

  it('clears the resumed session on a status update reporting error or done, so the next action resumes it first', async () => {
    const access = fakeAccess({ ok: true });
    const { panels } = harness(access, () => ({ ok: true }));
    const resumed = (panels as unknown as { resumed: Set<string> }).resumed;
    const pendingModels = (panels as unknown as { pendingModels: Map<string, string> }).pendingModels;
    expect(resumed.has('s1')).toBe(true);

    const baseSession = {
      sessionId: 's1',
      provider: 'claude',
      title: '',
      liveness: 'cold',
      lastActivityAt: '',
      transcriptPath: '',
      project: { rootPath: '/p' },
    };
    pendingModels.set('s1', 'sonnet');

    panels.routeSessionUpdate({ ...baseSession, status: 'error' } as never);
    expect(resumed.has('s1')).toBe(false);
    // A status update is not a resume, so a pick made while the runner was
    // dead must still be waiting for the next ensureResumed to carry it.
    expect(pendingModels.get('s1')).toBe('sonnet');

    resumed.add('s1');
    panels.routeSessionUpdate({ ...baseSession, status: 'done' } as never);
    expect(resumed.has('s1')).toBe(false);
  });
});
