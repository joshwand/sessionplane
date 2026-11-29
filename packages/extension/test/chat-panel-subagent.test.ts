// How a sidecar transcript request travels from a row to the daemon and back.
// Roughly a third of subagents never get an agentId — no .meta.json beside the
// sidecar — so the row asks with the toolUseId of the Agent call instead, and
// the daemon resolves it from that call's result text.

import { describe, expect, it } from 'vitest';

import { RpcErrorCodes } from '@sessionplane/protocol';

import { window, customPanels } from '../test/vscode-stub.js';

import { ChatPanels } from '../src/chat-panel.js';
import { DaemonRpcError } from '../src/daemon-client.js';

interface RecordedCall {
  method: string;
  params: unknown;
}

function harness(answer: (method: string, params: unknown) => unknown): {
  panels: ChatPanels;
  calls: RecordedCall[];
  posted: unknown[];
  panel: unknown;
} {
  const calls: RecordedCall[] = [];
  const posted: unknown[] = [];
  const client = {
    call: async (method: string, params: unknown): Promise<unknown> => {
      calls.push({ method, params });
      return answer(method, params);
    },
  };
  const panel = { webview: { postMessage: (message: unknown) => posted.push(message) } };
  // Only asAbsolutePath is reached: it is what the panel html is built from.
  const context = { asAbsolutePath: (relative: string) => `/ext/${relative}` };
  const panels = new ChatPanels(
    context as never,
    client as never,
    () => undefined,
  );
  return { panels, calls, posted, panel };
}

/** loadSubagentTranscript is private; the message router is the only caller. */
function load(
  panels: ChatPanels,
  panel: unknown,
  ref: { agentId?: string; toolUseId?: string },
): Promise<void> {
  return (
    panels as unknown as {
      loadSubagentTranscript: (
        sessionId: string,
        panel: unknown,
        ref: { agentId?: string; toolUseId?: string },
      ) => Promise<void>;
    }
  ).loadSubagentTranscript('s1', panel, ref);
}

const SUMMARY = { stepCount: 3, toolNames: ['Read'], status: 'ok' as const };

describe('reading a sidecar the row can only name by tool use id', () => {
  it('passes the toolUseId to the daemon and answers with the agentId it resolved', async () => {
    const { panels, calls, posted, panel } = harness(() => ({
      agentId: 'agent-resolved',
      toolUseId: 'toolu_1',
      items: [],
      summary: SUMMARY,
    }));
    await load(panels, panel, { toolUseId: 'toolu_1' });
    expect(calls).toEqual([
      { method: 'sessions.subagentTranscript', params: { sessionId: 's1', toolUseId: 'toolu_1' } },
    ]);
    expect(posted).toEqual([
      {
        type: 'subagentTranscript',
        agentId: 'agent-resolved',
        toolUseId: 'toolu_1',
        items: [],
        summary: SUMMARY,
      },
    ]);
  });

  it('forwards both identifiers when the row has both', async () => {
    const { panels, calls, panel } = harness(() => ({
      agentId: 'agent-1',
      items: [],
      summary: SUMMARY,
    }));
    await load(panels, panel, { agentId: 'agent-1', toolUseId: 'toolu_1' });
    expect(calls[0]?.params).toEqual({
      sessionId: 's1',
      agentId: 'agent-1',
      toolUseId: 'toolu_1',
    });
  });

  it('echoes the identifiers the request carried when the read fails', async () => {
    const { panels, posted, panel } = harness(() => {
      throw new DaemonRpcError(RpcErrorCodes.TaskNotFound, 'no sidecar');
    });
    await load(panels, panel, { toolUseId: 'toolu_1' });
    expect(posted).toEqual([
      {
        type: 'subagentTranscriptError',
        toolUseId: 'toolu_1',
        message:
          'No sidecar transcript exists for this subagent. A subagent writes one only once it starts working.',
      },
    ]);
  });
});

/**
 * A webview panel far enough along for ChatPanels to drive: it records what is
 * posted to it, and answers the reveal and lifecycle calls open() makes.
 */
function fakePanel(): {
  panel: unknown;
  posted: unknown[];
  reveals: number;
  fire: (message: unknown) => void;
} {
  const posted: unknown[] = [];
  const state = { reveals: 0 };
  let listener: ((message: unknown) => void) | undefined;
  const panel = {
    active: false,
    webview: {
      options: {} as Record<string, unknown>,
      html: '',
      asWebviewUri: (uri: unknown) => uri,
      cspSource: 'vscode-webview:',
      postMessage: (message: unknown) => posted.push(message),
      onDidReceiveMessage: (fn: (message: unknown) => void) => {
        listener = fn;
        return { dispose: () => undefined };
      },
    },
    reveal: () => {
      state.reveals += 1;
    },
    onDidChangeViewState: () => ({ dispose: () => undefined }),
    onDidDispose: () => ({ dispose: () => undefined }),
    dispose: () => undefined,
  };
  return {
    panel,
    posted,
    get reveals() {
      return state.reveals;
    },
    fire: (message: unknown) => listener?.(message),
  };
}

/** The private panel registry, which open() fills and openSubagent reads. */
function panelMap(panels: ChatPanels): Map<string, unknown> {
  return (panels as unknown as { panels: Map<string, unknown> }).panels;
}

/** Sessions whose webview has completed its ready handshake. */
function readySet(panels: ChatPanels): Set<string> {
  return (panels as unknown as { readyPanels: Set<string> }).readyPanels;
}

describe('opening a subagent from outside the transcript', () => {
  it('reveals the session panel and tells it which sidecar to show', async () => {
    const { panels } = harness(() => undefined);
    const fake = fakePanel();
    panelMap(panels).set('s1', fake.panel);
    customPanels.set('/s1.vsagent-session', { panel: fake.panel as never, preview: false });
    readySet(panels).add('s1');

    await panels.openSubagent('s1', {
      label: 'map the store',
      agentId: 'agent-1',
      toolUseId: 'toolu_1',
    });

    expect(fake.reveals).toBe(1);
    expect(fake.posted).toEqual([
      {
        type: 'showSubagent',
        label: 'map the store',
        agentId: 'agent-1',
        toolUseId: 'toolu_1',
      },
    ]);
  });

  it('holds the request for a panel that has not booted, and sends it on ready', async () => {
    const { panels } = harness((method) =>
      method === 'sessions.subscribe'
        ? {
            session: {
              sessionId: 's1',
              project: { rootPath: '/repos/alpha', name: 'alpha' },
              title: 'session s1',
              status: 'done',
              liveness: 'cold',
              lastActivityAt: '2026-08-13T00:00:00.000Z',
              transcriptPath: '/transcripts/s1.jsonl',
            },
            items: [],
          }
        : [],
    );
    const fake = fakePanel();
    const previous = window.createWebviewPanel;
    window.createWebviewPanel = (() => fake.panel) as typeof window.createWebviewPanel;
    try {
      await panels.openSubagent('s1', { label: 'map the store', agentId: 'agent-1' });
      // A panel created here has no listener yet, so nothing can have arrived.
      expect(fake.posted).toEqual([]);

      fake.fire({ type: 'ready' });
      // The ready handler awaits the subscribe round trip before it flushes.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(fake.posted).toContainEqual({
        type: 'showSubagent',
        label: 'map the store',
        agentId: 'agent-1',
      });
    } finally {
      window.createWebviewPanel = previous;
    }
  });

  it('lets the last of two clicks before ready win, and posts nothing before ready', async () => {
    const { panels } = harness((method) =>
      method === 'sessions.subscribe'
        ? {
            session: {
              sessionId: 's1',
              project: { rootPath: '/repos/alpha', name: 'alpha' },
              title: 'session s1',
              status: 'done',
              liveness: 'cold',
              lastActivityAt: '2026-08-13T00:00:00.000Z',
              transcriptPath: '/transcripts/s1.jsonl',
            },
            items: [],
          }
        : [],
    );
    const fake = fakePanel();
    const previous = window.createWebviewPanel;
    window.createWebviewPanel = (() => fake.panel) as typeof window.createWebviewPanel;
    try {
      // Row A: cold click creates and parks the panel.
      await panels.openSubagent('s1', { label: 'row A' });
      expect(fake.posted).toEqual([]);

      // Row B: a second click on the same session, still before the webview's
      // ready handshake. The panel now exists, but nothing is listening yet.
      await panels.openSubagent('s1', { label: 'row B' });
      expect(fake.posted).toEqual([]);

      fake.fire({ type: 'ready' });
      await new Promise((resolve) => setTimeout(resolve, 0));

      const shown = fake.posted.filter(
        (message): message is { type: string; label: string } =>
          typeof message === 'object' &&
          message !== null &&
          (message as { type?: unknown }).type === 'showSubagent',
      );
      expect(shown).toEqual([{ type: 'showSubagent', label: 'row B' }]);
    } finally {
      window.createWebviewPanel = previous;
    }
  });
});
