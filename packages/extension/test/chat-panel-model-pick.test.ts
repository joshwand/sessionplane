// Picking a model on a session with no live runner (status done) must not
// resume it just to apply the pick: TASK-97 AC #4. The pick is remembered and
// carried into the next sessions.resume call instead, normally triggered by
// the next send.

import { describe, expect, it } from 'vitest';

import { RpcErrorCodes } from '@sessionplane/protocol';

import { ChatPanels } from '../src/chat-panel.js';
import { DaemonRpcError } from '../src/daemon-client.js';

interface Harness {
  panels: ChatPanels;
  calls: { method: string; params: unknown }[];
  posted: Record<string, unknown>[];
  panel: unknown;
}

function harness(answer?: (method: string, params: unknown) => unknown): Harness {
  const calls: { method: string; params: unknown }[] = [];
  const posted: Record<string, unknown>[] = [];
  const client = {
    call: async (method: string, params: unknown): Promise<unknown> => {
      calls.push({ method, params });
      return answer?.(method, params) ?? { ok: true };
    },
  };
  const panel = {
    webview: { postMessage: (message: Record<string, unknown>) => posted.push(message) },
  };
  const panels = new ChatPanels({} as never, client as never, () => undefined);
  return { panels, calls, posted, panel };
}

/** onViewMessage is private; the webview's message listener is its only caller. */
function onViewMessage(panels: ChatPanels, sessionId: string, panel: unknown, message: unknown): Promise<void> {
  return (
    panels as unknown as {
      onViewMessage: (sessionId: string, panel: unknown, message: unknown) => Promise<void>;
    }
  ).onViewMessage(sessionId, panel, message);
}

function send(panels: ChatPanels, panel: unknown, text: string): Promise<void> {
  return (
    panels as unknown as {
      send: (sessionId: string, panel: unknown, text: string) => Promise<void>;
    }
  ).send('s1', panel, text);
}

describe('picking a model on a done session', () => {
  it('makes no daemon call and does not resume', async () => {
    const { panels, calls, panel } = harness();
    await onViewMessage(panels, 's1', panel, { type: 'setModel', model: 'opus' });
    expect(calls).toEqual([]);
  });

  it('is carried into the next resume, triggered by the next send', async () => {
    const { panels, calls, panel } = harness();
    await onViewMessage(panels, 's1', panel, { type: 'setModel', model: 'opus' });
    await send(panels, panel, 'hello');
    expect(calls).toEqual([
      { method: 'sessions.resume', params: { sessionId: 's1', model: 'opus' } },
      { method: 'sessions.send', params: { sessionId: 's1', text: 'hello' } },
    ]);
  });

  it('is cleared once applied: a later send does not resend the model', async () => {
    const { panels, calls, panel } = harness();
    await onViewMessage(panels, 's1', panel, { type: 'setModel', model: 'opus' });
    await send(panels, panel, 'first');
    calls.length = 0;
    await send(panels, panel, 'second');
    expect(calls).toEqual([{ method: 'sessions.send', params: { sessionId: 's1', text: 'second' } }]);
  });

  it('switches the live runner directly once the session is already resumed', async () => {
    const { panels, calls, panel } = harness();
    await send(panels, panel, 'first');
    calls.length = 0;
    await onViewMessage(panels, 's1', panel, { type: 'setModel', model: 'opus' });
    expect(calls).toEqual([
      { method: 'sessions.setModel', params: { sessionId: 's1', model: 'opus' } },
    ]);
  });

  it('holds the pick and reports no failure when a stale-resumed session\'s runner already exited', async () => {
    // `resumed` is only cleared on daemon reconnect or a NotAttached send
    // failure, so a session resumed earlier whose runner has since exited on
    // its own (status done) still reads as resumed here. sessions.setModel
    // then fails NotAttached, which must be treated the same as never having
    // resumed, not reported to the user.
    const { panels, calls, posted, panel } = harness((method) => {
      if (method === 'sessions.setModel') {
        throw new DaemonRpcError(RpcErrorCodes.NotAttached, `session s1 has no runner; resume first`);
      }
      return { ok: true };
    });
    await send(panels, panel, 'first');
    calls.length = 0;
    await onViewMessage(panels, 's1', panel, { type: 'setModel', model: 'opus' });
    expect(calls).toEqual([{ method: 'sessions.setModel', params: { sessionId: 's1', model: 'opus' } }]);
    expect(posted).not.toContainEqual(expect.objectContaining({ type: 'error' }));

    calls.length = 0;
    await send(panels, panel, 'second');
    expect(calls).toEqual([
      { method: 'sessions.resume', params: { sessionId: 's1', model: 'opus' } },
      { method: 'sessions.send', params: { sessionId: 's1', text: 'second' } },
    ]);
  });
});
