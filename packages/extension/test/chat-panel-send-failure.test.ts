// Every way a send can fail has to reach the webview as one 'sendFailed', because
// that message is the only thing standing between a failed send and a lost prompt.
// Three failures are driven here for real, by making the daemon client throw what
// each one actually throws: a rejection from the daemon, a session with no runner
// behind it, and a daemon that is not there at all.

import { describe, expect, it } from 'vitest';

import { RpcErrorCodes } from '@vsagent/protocol';

import { ChatPanels } from '../src/chat-panel.js';
import { DaemonRpcError } from '../src/daemon-client.js';

interface Harness {
  panels: ChatPanels;
  posted: Record<string, unknown>[];
  panel: unknown;
}

function harness(answer: (method: string) => unknown): Harness {
  const posted: Record<string, unknown>[] = [];
  const client = {
    call: async (method: string): Promise<unknown> => answer(method),
  };
  const panel = {
    webview: { postMessage: (message: Record<string, unknown>) => posted.push(message) },
  };
  const panels = new ChatPanels({} as never, client as never, () => undefined);
  return { panels, posted, panel };
}

/** send is private; the message router is its only caller. */
function send(panels: ChatPanels, panel: unknown, text: string): Promise<void> {
  return (
    panels as unknown as {
      send: (sessionId: string, panel: unknown, text: string) => Promise<void>;
    }
  ).send('s1', panel, text);
}

function failure(posted: Record<string, unknown>[]): { type: string; message: string } {
  const message = posted.find((m) => m['type'] === 'sendFailed');
  expect(message).toBeDefined();
  return message as unknown as { type: string; message: string };
}

describe('what the panel tells the webview when a send does not land', () => {
  it('reports a send the daemon rejected, in the daemon own words', async () => {
    const { panels, posted, panel } = harness((method) => {
      if (method === 'sessions.send') {
        throw new DaemonRpcError(RpcErrorCodes.InvalidParams, 'attachment 1: unreadable');
      }
      return { ok: true };
    });
    await send(panels, panel, 'keep me');
    expect(failure(posted).message).toBe('That message was not sent. attachment 1: unreadable');
  });

  it('reports a session whose runner is gone', async () => {
    const { panels, posted, panel } = harness((method) => {
      if (method === 'sessions.send') {
        throw new DaemonRpcError(RpcErrorCodes.NotAttached, 'no runner');
      }
      return { ok: true };
    });
    await send(panels, panel, 'keep me');
    expect(failure(posted).message).toContain('no running agent');
  });

  it('reports a daemon that is not there, which fails before the send is even tried', async () => {
    // A disconnected daemon fails at the resume this send does first, so the
    // failure never reaches sessions.send at all — and still has to come back
    // as sendFailed rather than as a silent drop.
    const { panels, posted, panel } = harness(() => {
      throw new Error('connect ECONNREFUSED /tmp/vsagent.sock');
    });
    await send(panels, panel, 'keep me');
    expect(failure(posted).message).toBe(
      'Could not send the message: connect ECONNREFUSED /tmp/vsagent.sock',
    );
  });
});
