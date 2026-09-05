// B43 increment 4: opening a session's chat with a search hit's jump target
// (uuid/cursor). Mirrors chat-panel-subagent.test.ts's fakes and pending-queue
// coverage, since jumpTo's own queue (pendingJumps) exists for the identical
// reason pendingSubagents does — a panel can outlive its own webview's ready
// handshake, and a request against it has nowhere to land until that arrives.

import { describe, expect, it } from 'vitest';

import { window, customPanels } from '../test/vscode-stub.js';

import { ChatPanels } from '../src/chat-panel.js';

function harness(answer: (method: string, params: unknown) => unknown): {
  panels: ChatPanels;
} {
  const client = {
    call: async (method: string, params: unknown): Promise<unknown> => answer(method, params),
  };
  const context = { asAbsolutePath: (relative: string) => `/ext/${relative}` };
  return { panels: new ChatPanels(context as never, client as never, () => undefined) };
}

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

/** The private panel registry, which open() fills. */
function panelMap(panels: ChatPanels): Map<string, unknown> {
  return (panels as unknown as { panels: Map<string, unknown> }).panels;
}

/** Sessions whose webview has completed its ready handshake. */
function readySet(panels: ChatPanels): Set<string> {
  return (panels as unknown as { readyPanels: Set<string> }).readyPanels;
}

const SUBSCRIBE_ANSWER = {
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
};

describe('jumping to a search hit from outside the transcript (B43 increment 4)', () => {
  it('reveals an already-open, ready panel and posts the jump straight away — the core jump path', async () => {
    const { panels } = harness(() => undefined);
    const fake = fakePanel();
    panelMap(panels).set('s1', fake.panel);
    customPanels.set('/s1.vsagent-session', { panel: fake.panel as never, preview: false });
    readySet(panels).add('s1');

    await panels.open('s1', { uuid: 'rec-1', cursor: '2048' });

    expect(fake.reveals).toBe(1);
    expect(fake.posted).toEqual([{ type: 'jumpTo', uuid: 'rec-1', cursor: '2048' }]);
  });

  it('holds the jump for a fresh panel that has not booted, and sends it on ready', async () => {
    const { panels } = harness((method) =>
      method === 'sessions.subscribe' ? SUBSCRIBE_ANSWER : [],
    );
    const fake = fakePanel();
    const previous = window.createWebviewPanel;
    window.createWebviewPanel = (() => fake.panel) as typeof window.createWebviewPanel;
    try {
      await panels.open('s1', { uuid: 'rec-1', cursor: '2048' });
      // No listener yet, so nothing can have arrived.
      expect(fake.posted).toEqual([]);

      fake.fire({ type: 'ready' });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(fake.posted).toContainEqual({ type: 'jumpTo', uuid: 'rec-1', cursor: '2048' });
    } finally {
      window.createWebviewPanel = previous;
    }
  });

  it('holds a jump asked for against an already-created, not-yet-ready panel', async () => {
    const { panels } = harness((method) =>
      method === 'sessions.subscribe' ? SUBSCRIBE_ANSWER : [],
    );
    const fake = fakePanel();
    const previous = window.createWebviewPanel;
    window.createWebviewPanel = (() => fake.panel) as typeof window.createWebviewPanel;
    try {
      // First open: plain, no jump, creates the panel.
      await panels.open('s1');
      expect(fake.posted).toEqual([]);

      // Second click, before ready, this time with a jump target — the panel
      // already exists, so this exercises deliverJump's own not-ready branch
      // rather than open()'s pendingJumps.set on creation.
      await panels.open('s1', { uuid: 'rec-2', cursor: '4096' });
      expect(fake.posted).toEqual([]);

      fake.fire({ type: 'ready' });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(fake.posted).toContainEqual({ type: 'jumpTo', uuid: 'rec-2', cursor: '4096' });
    } finally {
      window.createWebviewPanel = previous;
    }
  });

  it('opens with no jump message at all when no jump target was given', async () => {
    const { panels } = harness(() => undefined);
    const fake = fakePanel();
    panelMap(panels).set('s1', fake.panel);
    customPanels.set('/s1.vsagent-session', { panel: fake.panel as never, preview: false });
    readySet(panels).add('s1');

    await panels.open('s1');

    expect(fake.posted.some((m) => (m as { type?: unknown }).type === 'jumpTo')).toBe(false);
  });

  it('lets the last of two jumps before ready win', async () => {
    const { panels } = harness((method) =>
      method === 'sessions.subscribe' ? SUBSCRIBE_ANSWER : [],
    );
    const fake = fakePanel();
    const previous = window.createWebviewPanel;
    window.createWebviewPanel = (() => fake.panel) as typeof window.createWebviewPanel;
    try {
      await panels.open('s1', { uuid: 'rec-first', cursor: '1' });
      await panels.open('s1', { uuid: 'rec-second', cursor: '2' });

      fake.fire({ type: 'ready' });
      await new Promise((resolve) => setTimeout(resolve, 0));

      const jumps = fake.posted.filter((m) => (m as { type?: unknown }).type === 'jumpTo');
      expect(jumps).toEqual([{ type: 'jumpTo', uuid: 'rec-second', cursor: '2' }]);
    } finally {
      window.createWebviewPanel = previous;
    }
  });
});
