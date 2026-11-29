// Sidebar setRead reaches the daemon as sessions.markRead, and a chat panel
// marks its session read only while it is visible in a focused window.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Session } from '@sessionplane/protocol';

import { ChatPanels } from '../src/chat-panel.js';
import { markSessionsRead } from '../src/extension.js';
import { window, windowStateEvents } from './vscode-stub.js';

const createWebviewPanel = window.createWebviewPanel;

function session(overrides: Partial<Session> = {}): Session {
  return {
    sessionId: 's1',
    title: 'Chat',
    project: { rootPath: '/repo', name: 'repo' },
    liveness: 'cold',
    ...overrides,
  } as unknown as Session;
}

describe('markSessionsRead', () => {
  it('calls sessions.markRead with the ids and flag', async () => {
    const calls: unknown[] = [];
    const daemon = {
      connected: true,
      call: async (m: string, p: unknown) => {
        calls.push([m, p]);
        return { ok: true };
      },
    };
    await markSessionsRead(daemon as never, ['a', 'b'], false, () => undefined);
    expect(calls).toEqual([['sessions.markRead', { sessionIds: ['a', 'b'], read: false }]]);
  });

  it('logs a failed call', async () => {
    const logs: string[] = [];
    const daemon = {
      connected: true,
      call: async () => {
        throw new Error('boom');
      },
    };
    await markSessionsRead(daemon as never, ['a'], true, (m) => logs.push(m));
    expect(logs[0]).toContain('boom');
  });
});

describe('chat panel mark read', () => {
  const MARK_READ_WAIT_MS = 600;
  let visible: boolean;
  let viewListener: (() => void) | undefined;
  let markCalls: unknown[];
  let panels: ChatPanels;
  let receive: (m: unknown) => void;
  let snapshotSession: Session;

  async function open(): Promise<void> {
    await panels.open('s1');
    receive({ type: 'ready' });
    await vi.advanceTimersByTimeAsync(0);
  }

  beforeEach(() => {
    vi.useFakeTimers();
    visible = true;
    viewListener = undefined;
    markCalls = [];
    snapshotSession = session();
    window.state.focused = true;
    const webview = {
      postMessage: () => Promise.resolve(true),
      onDidReceiveMessage: (l: (m: unknown) => void) => {
        receive = l;
        return { dispose: () => undefined };
      },
      asWebviewUri: (u: { fsPath: string }) => u.fsPath,
      cspSource: 'x',
      html: '',
    };
    const panel = {
      title: '',
      get visible() {
        return visible;
      },
      active: true,
      reveal: () => undefined,
      dispose: () => undefined,
      onDidDispose: () => ({ dispose: () => undefined }),
      onDidChangeViewState: (l: () => void) => {
        viewListener = l;
        return { dispose: () => undefined };
      },
      webview,
    };
    window.createWebviewPanel = (() => panel) as unknown as typeof window.createWebviewPanel;
    const client = {
      call: async (method: string, params: unknown): Promise<unknown> => {
        if (method === 'sessions.subscribe') return { session: snapshotSession, items: [] };
        if (method === 'sessions.markRead') {
          markCalls.push(params);
          return { ok: true };
        }
        if (method === 'commands.list') return { commands: [] };
        if (method === 'models.list') return { models: [] };
        return {};
      },
    };
    panels = new ChatPanels({ asAbsolutePath: (p: string) => p } as never, client as never, () => undefined);
  });

  afterEach(() => {
    panels.disposeAll();
    window.createWebviewPanel = createWebviewPanel;
    window.state.focused = true;
    vi.useRealTimers();
  });

  it('marks read once, debounced, for a visible focused panel with an unread update', async () => {
    await open();
    panels.routeSessionUpdate(session({ unread: true }));
    panels.routeSessionUpdate(session({ unread: true, title: 'again' }));
    expect(markCalls).toEqual([]);
    await vi.advanceTimersByTimeAsync(MARK_READ_WAIT_MS);
    expect(markCalls).toEqual([{ sessionIds: ['s1'], read: true }]);
  });

  it('marks read on open when the snapshot is unread', async () => {
    snapshotSession = session({ unread: true });
    await open();
    await vi.advanceTimersByTimeAsync(MARK_READ_WAIT_MS);
    expect(markCalls).toHaveLength(1);
  });

  it('does not mark read while the panel is hidden, then does on reveal', async () => {
    await open();
    visible = false;
    panels.routeSessionUpdate(session({ unread: true }));
    await vi.advanceTimersByTimeAsync(MARK_READ_WAIT_MS);
    expect(markCalls).toEqual([]);
    visible = true;
    viewListener?.();
    await vi.advanceTimersByTimeAsync(MARK_READ_WAIT_MS);
    expect(markCalls).toHaveLength(1);
  });

  it('does not mark read in an unfocused window, then does on focus', async () => {
    await open();
    window.state.focused = false;
    panels.routeSessionUpdate(session({ unread: true }));
    await vi.advanceTimersByTimeAsync(MARK_READ_WAIT_MS);
    expect(markCalls).toEqual([]);
    window.state.focused = true;
    windowStateEvents.fire({ focused: true });
    await vi.advanceTimersByTimeAsync(MARK_READ_WAIT_MS);
    expect(markCalls).toHaveLength(1);
  });

  it('does nothing when unread is absent or false', async () => {
    await open();
    panels.routeSessionUpdate(session());
    panels.routeSessionUpdate(session({ unread: false }));
    await vi.advanceTimersByTimeAsync(MARK_READ_WAIT_MS);
    expect(markCalls).toEqual([]);
  });

  it('skips the RPC when the session turns read before the debounce fires', async () => {
    await open();
    panels.routeSessionUpdate(session({ unread: true }));
    panels.routeSessionUpdate(session({ unread: false }));
    await vi.advanceTimersByTimeAsync(MARK_READ_WAIT_MS);
    expect(markCalls).toEqual([]);
  });
});
