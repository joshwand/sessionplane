// The chat panel's tab has to follow a session rename. A new session subscribes
// under a placeholder title and acquires its real one later, over session.updated
// — so the tab is labelled twice, and these tests drive the real path both times:
// a fake WebviewPanel handed back from createWebviewPanel, opened through
// ChatPanels.open, subscribed through the webview's own ready handshake, and then
// renamed through the same routeSessionUpdate the extension's event router calls.

import { afterEach, describe, expect, it } from 'vitest';

import type { Session } from '@vsagent/protocol';

import { ChatPanels, panelTitle } from '../src/chat-panel.js';
import { window } from './vscode-stub.js';

const createWebviewPanel = window.createWebviewPanel;

afterEach(() => {
  window.createWebviewPanel = createWebviewPanel;
});

/** A session as the daemon reports it, with only the fields the panel reads. */
function session(title: string, overrides: Partial<Session> = {}): Session {
  return {
    sessionId: 's1',
    title,
    project: { rootPath: '/repo', name: 'repo' },
    liveness: 'cold',
    ...overrides,
  } as unknown as Session;
}

interface FakePanel {
  title: string;
  visible: boolean;
  active: boolean;
  disposed: boolean;
  reveal: () => void;
  dispose: () => void;
  onDidDispose: (listener: () => void) => { dispose: () => void };
  onDidChangeViewState: (listener: () => void) => { dispose: () => void };
  /** Delivers a message as the webview would, driving onDidReceiveMessage. */
  receive: (message: unknown) => void;
  posted: Record<string, unknown>[];
  webview: Record<string, unknown>;
}

/**
 * A WebviewPanel faithful on the two points these tests turn on. `title` is a
 * real property, and every member asserted here — `title` either way and
 * `webview` — throws once the panel is disposed, which is what the extension
 * host's ExtHostWebviewPanel does through its own assertNotDisposed. Its
 * `dispose` fires onDidDispose synchronously, as the host's does, so nothing
 * can observe a disposed panel that is still registered.
 */
function fakePanel(initialTitle = ''): FakePanel {
  let title = initialTitle;
  let receiver: ((message: unknown) => void) | undefined;
  const disposeListeners: (() => void)[] = [];
  const assertNotDisposed = (): void => {
    if (panel.disposed) throw new Error('Webview is disposed');
  };
  const webview = {
    postMessage: (message: Record<string, unknown>) => {
      panel.posted.push(message);
      return Promise.resolve(true);
    },
    onDidReceiveMessage: (listener: (message: unknown) => void) => {
      receiver = listener;
      return { dispose: () => undefined };
    },
    asWebviewUri: (uri: { fsPath: string }) => `vscode-webview://${uri.fsPath}`,
    cspSource: 'vscode-webview://host',
    html: '',
  };
  const panel: FakePanel = {
    get title(): string {
      assertNotDisposed();
      return title;
    },
    set title(value: string) {
      assertNotDisposed();
      title = value;
    },
    visible: true,
    active: true,
    disposed: false,
    reveal: () => undefined,
    dispose: () => {
      panel.disposed = true;
      for (const listener of [...disposeListeners]) listener();
    },
    onDidDispose: (listener: () => void) => {
      disposeListeners.push(listener);
      return { dispose: () => undefined };
    },
    onDidChangeViewState: () => ({ dispose: () => undefined }),
    receive: (message: unknown) => receiver?.(message),
    posted: [],
    get webview(): Record<string, unknown> {
      assertNotDisposed();
      return webview;
    },
  };
  return panel;
}

/** The title chat-panel opens a panel under, before the session names itself. */
const CREATED_WITH_TITLE = 'Agent Chat';

interface Harness {
  panels: ChatPanels;
  panel: FakePanel;
  /** The title argument createWebviewPanel was called with, once open() has run. */
  createdWith: () => string | undefined;
  /** Opens the panel and completes the webview ready handshake, so it subscribes. */
  open: () => Promise<void>;
}

/**
 * ChatPanels wired to a fake panel and a daemon client that answers
 * sessions.subscribe with `snapshot` and everything else with an empty result.
 */
function harness(snapshotTitle: string): Harness {
  const panel = fakePanel();
  let createdWith: string | undefined;
  window.createWebviewPanel = ((_viewType: string, title: string) => {
    createdWith = title;
    panel.title = title;
    return panel;
  }) as unknown as typeof window.createWebviewPanel;
  const client = {
    call: async (method: string): Promise<unknown> => {
      if (method === 'sessions.subscribe') {
        return { session: session(snapshotTitle), items: [] };
      }
      if (method === 'commands.list') return { commands: [] };
      if (method === 'models.list') return { models: [] };
      return {};
    },
  };
  const context = { asAbsolutePath: (p: string) => `/ext/${p}` };
  const panels = new ChatPanels(context as never, client as never, () => undefined);
  return {
    panels,
    panel,
    createdWith: () => createdWith,
    open: async (): Promise<void> => {
      await panels.open('s1');
      panel.receive({ type: 'ready' });
      // The ready handler awaits the subscribe round trip; let it settle.
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

describe('the chat panel tab label', () => {
  it('opens the tab under the placeholder, before the session is known', async () => {
    const { panels, panel, createdWith } = harness('New session');
    // Deliberately not the full open(): the tab exists as soon as the panel is
    // created, and carries this label until the subscribe round trip answers.
    await panels.open('s1');

    expect(createdWith()).toBe(CREATED_WITH_TITLE);
    expect(panel.title).toBe(CREATED_WITH_TITLE);
  });

  it('follows a rename that arrives after the panel subscribed', async () => {
    const { panels, panel, open } = harness('New session');
    await open();
    expect(panel.title).toBe('New session');

    panels.routeSessionUpdate(session('Fix the tab title on rename'));

    expect(panel.title).toBe('Fix the tab title on rename');
  });

  it('follows every rename, not only the first', async () => {
    const { panels, panel, open } = harness('New session');
    await open();

    panels.routeSessionUpdate(session('Reading the backlog'));
    expect(panel.title).toBe('Reading the backlog');
    panels.routeSessionUpdate(session('Fixing the panel title'));
    expect(panel.title).toBe('Fixing the panel title');
    panels.routeSessionUpdate(session('Writing the tests'));
    expect(panel.title).toBe('Writing the tests');
  });

  it('keeps the placeholder for a session that never acquires a title', async () => {
    const { panels, panel, open } = harness('');
    await open();
    expect(panel.title).toBe('Agent Chat');

    // Updates keep coming as the session runs; none of them names it.
    panels.routeSessionUpdate(session(''));

    expect(panel.title).toBe('Agent Chat');
  });

  it('takes a rename while the panel is hidden', async () => {
    const { panels, panel, open } = harness('New session');
    await open();
    panel.visible = false;
    panel.active = false;

    panels.routeSessionUpdate(session('Renamed while in the background'));

    expect(panel.title).toBe('Renamed while in the background');
  });

  it('cuts a rename too long for a tab as it arrives', async () => {
    const { panels, panel, open } = harness('New session');
    await open();

    const long = 'Investigate why the daemon drops the tail of a transcript after a compact';
    panels.routeSessionUpdate(session(long));

    expect(panel.title).toBe('Investigate why the daemon drops the ta…');
    expect(panel.title.length).toBe(40);
  });

  it('ignores a rename for a panel that has been disposed', async () => {
    // Every member of a disposed panel throws, so what keeps a late rename
    // harmless is that dispose unregisters the panel before the rename can be
    // routed: the host fires onDidDispose inside dispose(), and the fake does
    // too. The update then finds nothing to write to.
    const { panels, panel, open } = harness('New session');
    await open();
    panel.dispose();

    expect(() => panels.routeSessionUpdate(session('Too late'))).not.toThrow();
    expect(panel.disposed).toBe(true);
  });

  it('drops the whole subscribe when the panel dies mid-round-trip', async () => {
    // The subscribe round trip is asynchronous, so the tab can be closed while
    // it is in flight. Every member of a disposed panel throws — title, and the
    // webview the snapshot would be posted to — so the reply has to be dropped
    // rather than delivered, quietly and without an unhandled rejection.
    const panel = fakePanel();
    window.createWebviewPanel = ((_viewType: string, title: string) => {
      panel.title = title;
      return panel;
    }) as unknown as typeof window.createWebviewPanel;
    const logged: string[] = [];
    const client = {
      call: async (method: string): Promise<unknown> => {
        if (method === 'sessions.subscribe') {
          panel.dispose();
          return { session: session('Closed before this landed'), items: [] };
        }
        return { commands: [], models: [] };
      },
    };
    const panels = new ChatPanels(
      { asAbsolutePath: (p: string) => `/ext/${p}` } as never,
      client as never,
      (message) => logged.push(message),
    );
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown): void => void rejections.push(reason);
    process.on('unhandledRejection', onRejection);
    try {
      await panels.open('s1');
      panel.receive({ type: 'ready' });
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.off('unhandledRejection', onRejection);
    }

    expect(rejections).toEqual([]);
    expect(panel.posted.some((m) => m['type'] === 'snapshot')).toBe(false);
    expect(logged.some((m) => m.startsWith('subscribe failed'))).toBe(false);
  });
});

describe('how a session title becomes a tab label', () => {
  it('cuts a title too long for a tab and marks the cut', () => {
    const long = 'Investigate why the daemon drops the tail of a transcript after a compact';
    const label = panelTitle(long);
    expect(label.length).toBeLessThanOrEqual(40);
    expect(label.endsWith('…')).toBe(true);
    expect(long.startsWith(label.slice(0, -1))).toBe(true);
  });

  it('leaves a title that already fits alone', () => {
    expect(panelTitle('Fix the tab title')).toBe('Fix the tab title');
  });

  it('keeps the boundary either side of the limit', () => {
    const exact = 'a'.repeat(40);
    expect(panelTitle(exact)).toBe(exact);
    const overLongByOne = 'a'.repeat(41);
    expect(panelTitle(overLongByOne)).toBe(`${'a'.repeat(39)}…`);
  });

  it('cuts on characters, so an emoji at the limit is dropped whole', () => {
    // The emoji is a surrogate pair, and it straddles the cut: sliced by UTF-16
    // unit it would leave half of it behind, which renders as a replacement
    // character.
    const label = panelTitle(`${'a'.repeat(38)}🙂 and more besides`);
    expect(label).toBe(`${'a'.repeat(38)}🙂…`);
    expect(label).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    expect([...label]).toHaveLength(40);
  });

  it('collapses the newlines a multi-line first prompt puts in a title', () => {
    expect(panelTitle('Fix the tab\n  title\ton rename')).toBe('Fix the tab title on rename');
  });

  it('falls back for an empty or missing title', () => {
    expect(panelTitle('')).toBe('Agent Chat');
    expect(panelTitle('   ')).toBe('Agent Chat');
    expect(panelTitle(undefined)).toBe('Agent Chat');
  });
});
