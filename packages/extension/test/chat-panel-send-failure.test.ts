// Every way a send can fail has to reach the webview as one 'sendFailed', because
// that message is the only thing standing between a failed send and a lost prompt.
// Three failures are driven here for real, by making the daemon client throw what
// each one actually throws: a rejection from the daemon, a session with no runner
// behind it, and a daemon that is not there at all.

import { describe, expect, it } from 'vitest';

import { RpcErrorCodes, type Attachment } from '@sessionplane/protocol';

import { ChatPanels } from '../src/chat-panel.js';
import { DaemonRpcError } from '../src/daemon-client.js';

interface Harness {
  panels: ChatPanels;
  posted: Record<string, unknown>[];
  panel: unknown;
}

function harness(answer: (method: string, params: unknown) => unknown): Harness {
  const posted: Record<string, unknown>[] = [];
  const client = {
    call: async (method: string, params: unknown): Promise<unknown> => answer(method, params),
  };
  const panel = {
    webview: { postMessage: (message: Record<string, unknown>) => posted.push(message) },
  };
  const panels = new ChatPanels({} as never, client as never, () => undefined);
  return { panels, posted, panel };
}

/** send is private; the message router is its only caller. */
function send(
  panels: ChatPanels,
  panel: unknown,
  text: string,
  attachments?: readonly Attachment[],
): Promise<void> {
  return (
    panels as unknown as {
      send: (
        sessionId: string,
        panel: unknown,
        text: string,
        attachments?: readonly Attachment[],
      ) => Promise<void>;
    }
  ).send('s1', panel, text, attachments);
}

function interruptAndSend(
  panels: ChatPanels,
  panel: unknown,
  text: string,
  attachments?: readonly Attachment[],
): Promise<void> {
  return (
    panels as unknown as {
      interruptAndSend: (
        sessionId: string,
        panel: unknown,
        text: string,
        attachments?: readonly Attachment[],
      ) => Promise<void>;
    }
  ).interruptAndSend('s1', panel, text, attachments);
}

function failure(posted: Record<string, unknown>[]): { type: string; message: string } {
  const message = posted.find((m) => m['type'] === 'sendFailed');
  expect(message).toBeDefined();
  return message as unknown as { type: string; message: string };
}

describe('what the panel tells the webview when a send does not land', () => {
  it('forwards interrupt-and-send with attachments and accepts it only after the daemon succeeds', async () => {
    const calls: { method: string; params: unknown }[] = [];
    const { panels, posted, panel } = harness((method, params) => {
      calls.push({ method, params });
      return { ok: true, attachedTokens: { tokens: 11, partial: false } };
    });
    const attachment: Attachment = { kind: 'text', text: 'replacement context', name: 'context.txt' };
    await interruptAndSend(panels, panel, 'replace the active turn', [attachment]);
    expect(calls).toEqual([{
      method: 'sessions.interruptAndSend',
      params: { sessionId: 's1', text: 'replace the active turn', attachments: [attachment] },
    }]);
    expect(posted).toContainEqual({ type: 'attachedTokens', tokens: 11, partial: false });
    expect(posted).toContainEqual({ type: 'interruptAndSendAccepted' });
  });

  it('keeps the replacement queued when interrupt-and-send fails', async () => {
    const { panels, posted, panel } = harness(() => {
      throw new DaemonRpcError(RpcErrorCodes.InvalidRequest, 'the interrupted session stopped');
    });
    await interruptAndSend(panels, panel, 'keep this draft');
    expect(failure(posted).message).toBe('Could not send the message: the interrupted session stopped');
    expect(posted).not.toContainEqual(expect.objectContaining({ type: 'interruptAndSendAccepted' }));
  });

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

  it('restarts a session whose remembered runner is gone and retries its unsent turn once', async () => {
    let sends = 0;
    const calls: string[] = [];
    const sentParams: unknown[] = [];
    const { panels, posted, panel } = harness((method, params) => {
      calls.push(method);
      if (method === 'sessions.send') {
        sentParams.push(params);
        sends += 1;
        if (sends === 1) throw new DaemonRpcError(RpcErrorCodes.NotAttached, 'no runner');
      }
      return { ok: true };
    });
    const attachment: Attachment = { kind: 'text', text: 'attached source', name: 'source.txt' };
    await send(panels, panel, 'keep me', [attachment]);
    expect(calls).toEqual(['sessions.resume', 'sessions.send', 'sessions.resume', 'sessions.send']);
    expect(sentParams).toEqual([
      { sessionId: 's1', text: 'keep me', attachments: [attachment] },
      { sessionId: 's1', text: 'keep me', attachments: [attachment] },
    ]);
    expect(posted).not.toContainEqual(expect.objectContaining({ type: 'sendFailed' }));
  });

  it('stops after one retry when the restarted session has no runner either', async () => {
    const calls: string[] = [];
    const { panels, posted, panel } = harness((method) => {
      calls.push(method);
      if (method === 'sessions.send') throw new DaemonRpcError(RpcErrorCodes.NotAttached, 'no runner');
      return { ok: true };
    });
    await send(panels, panel, 'keep me');
    expect(calls).toEqual(['sessions.resume', 'sessions.send', 'sessions.resume', 'sessions.send']);
    expect(failure(posted).message).toContain('no running agent');
  });

  it('does not send when the restart finds an external live driver', async () => {
    let resumes = 0;
    const calls: string[] = [];
    const { panels, posted, panel } = harness((method) => {
      calls.push(method);
      if (method === 'sessions.resume') {
        resumes += 1;
        if (resumes === 2) {
          throw new DaemonRpcError(RpcErrorCodes.SessionBusyElsewhere, 'busy in another process');
        }
      }
      if (method === 'sessions.send') throw new DaemonRpcError(RpcErrorCodes.NotAttached, 'no runner');
      return { ok: true };
    });
    await send(panels, panel, 'keep me');
    expect(calls).toEqual(['sessions.resume', 'sessions.send', 'sessions.resume']);
    expect(failure(posted).message).toContain('busy in another process');
  });

  it('reports a daemon that is not there, which fails before the send is even tried', async () => {
    // A disconnected daemon fails at the resume this send does first, so the
    // failure never reaches sessions.send at all — and still has to come back
    // as sendFailed rather than as a silent drop.
    const { panels, posted, panel } = harness(() => {
      throw new Error('connect ECONNREFUSED /tmp/sessionplane.sock');
    });
    await send(panels, panel, 'keep me');
    expect(failure(posted).message).toBe(
      'Could not send the message: connect ECONNREFUSED /tmp/sessionplane.sock',
    );
  });
});
