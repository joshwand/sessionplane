// Host half of the sessions sidebar: what SidebarViewProvider pushes across
// the bridge, when it pushes it, and what it does with what the view posts
// back. The view itself is a fake WebviewView; the rendering half lives in the
// webview package's suite.

import { beforeEach, describe, expect, it } from 'vitest';

import type { Session } from '@vsagent/protocol';

import { CONNECTING_STATUS, SidebarViewProvider } from '../src/sidebar-view.js';
import { webviewHtml } from '../src/webview-html.js';

const NOW_ISO = '2026-08-12T15:00:00.000Z';

function session(sessionId: string, overrides: Partial<Session> = {}): Session {
  const rootPath = overrides.project?.rootPath ?? '/repos/alpha';
  return {
    project: { rootPath, name: rootPath.split('/').pop() ?? rootPath },
    title: `session ${sessionId}`,
    status: 'done',
    liveness: 'cold',
    lastActivityAt: NOW_ISO,
    transcriptPath: `/transcripts/${sessionId}.jsonl`,
    sessionId,
    ...overrides,
  };
}

interface Posted {
  type: string;
  [key: string]: unknown;
}

/** Fake WebviewView: records posts and lets a test fire the view's events. */
function fakeView() {
  const posted: Posted[] = [];
  let messageListener: ((message: unknown) => void) | undefined;
  let visibilityListener: (() => void) | undefined;
  let disposeListener: (() => void) | undefined;
  const view = {
    visible: true,
    description: undefined as string | undefined,
    webview: {
      options: {} as Record<string, unknown>,
      html: '',
      cspSource: 'vscode-resource://test',
      asWebviewUri: (uri: { fsPath: string }) => ({
        toString: () => `vscode-resource://test${uri.fsPath}`,
      }),
      postMessage: (message: Posted) => {
        posted.push(message);
        return Promise.resolve(true);
      },
      onDidReceiveMessage: (listener: (message: unknown) => void) => {
        messageListener = listener;
        return { dispose: () => undefined };
      },
    },
    onDidChangeVisibility: (listener: () => void) => {
      visibilityListener = listener;
      return { dispose: () => undefined };
    },
    onDidDispose: (listener: () => void) => {
      disposeListener = listener;
      return { dispose: () => undefined };
    },
  };
  return {
    view,
    posted,
    send: (message: unknown) => messageListener?.(message),
    changeVisibility: (visible: boolean) => {
      view.visible = visible;
      visibilityListener?.();
    },
    dispose: () => disposeListener?.(),
    typesOf: (type: string) => posted.filter((m) => m.type === type),
  };
}

const context = {
  asAbsolutePath: (relative: string) => `/ext/${relative}`,
} as unknown as import('vscode').ExtensionContext;

describe('SidebarViewProvider', () => {
  let opened: string[];

  beforeEach(() => {
    opened = [];
  });

  function provider(): SidebarViewProvider {
    return new SidebarViewProvider(context, (sessionId) => opened.push(sessionId));
  }

  it('answers the ready handshake with the whole state, so a late view misses nothing', () => {
    const p = provider();
    p.setSessions([session('a'), session('b')]);
    p.setPinnedSessionIds(['a']);
    p.setScope('workspace');

    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    fake.posted.length = 0;
    fake.send({ type: 'ready' });

    const types = fake.posted.map((m) => m.type);
    expect(types).toEqual(['workspaceRoots', 'pinned', 'scope', 'sessions']);
    expect(fake.typesOf('pinned')[0].sessionIds).toEqual(['a']);
    expect(fake.typesOf('scope')[0].scope).toBe('workspace');
    expect((fake.typesOf('sessions')[0].sessions as Session[]).map((s) => s.sessionId)).toEqual([
      'a',
      'b',
    ]);
  });

  it('answers the handshake with the status instead of the list while one stands in for it', () => {
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    fake.posted.length = 0;
    fake.send({ type: 'ready' });

    expect(fake.typesOf('sessions')).toHaveLength(0);
    expect(fake.typesOf('status')[0].text).toBe(CONNECTING_STATUS);
  });

  it('pushes connection states as status messages', () => {
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    p.setMessage('Reconnecting to daemon…');
    p.setMessage('daemon bundle missing — run pnpm build');

    expect(fake.typesOf('status').map((m) => m.text)).toEqual([
      'Reconnecting to daemon…',
      'daemon bundle missing — run pnpm build',
    ]);
  });

  it('pushes a session list, then upserts on top of it', () => {
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    p.setSessions([session('a')]);
    p.upsert(session('b'));
    p.upsert(session('a', { status: 'running' }));

    expect(fake.typesOf('sessionUpsert').map((m) => (m.session as Session).sessionId)).toEqual([
      'b',
      'a',
    ]);
    // The upserts land in the held list too, so the next full push carries them.
    fake.posted.length = 0;
    p.refreshView();
    const sessions = fake.typesOf('sessions')[0].sessions as Session[];
    expect(sessions.map((s) => s.sessionId)).toEqual(['a', 'b']);
    expect(sessions[0].status).toBe('running');
  });

  it('holds state before the view resolves and pushes it on the handshake', () => {
    const p = provider();
    p.setSessions([session('a')]);
    p.upsert(session('b'));

    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    fake.send({ type: 'ready' });
    const sessions = fake.typesOf('sessions').at(-1)?.sessions as Session[];
    expect(sessions.map((s) => s.sessionId)).toEqual(['a', 'b']);
  });

  it('re-pushes the held list when the view becomes visible again, and not when it hides', () => {
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    p.setSessions([session('a')]);

    fake.posted.length = 0;
    fake.changeVisibility(false);
    expect(p.visible).toBe(false);
    expect(fake.typesOf('sessions')).toHaveLength(0);

    fake.changeVisibility(true);
    expect(p.visible).toBe(true);
    expect(fake.typesOf('sessions')).toHaveLength(1);
  });

  it('skips the refresh push while a status stands in for the list', () => {
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    p.setSessions([session('a')]);
    p.setMessage('Reconnecting to daemon…');

    fake.posted.length = 0;
    p.refreshView();
    expect(fake.typesOf('sessions')).toHaveLength(0);
  });

  it('carries the scope in the view description as well as across the bridge', () => {
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    expect(fake.view.description).toBe('All');

    p.setScope('active');
    expect(p.getScope()).toBe('active');
    expect(fake.view.description).toBe('Active');
    expect(fake.typesOf('scope').at(-1)?.scope).toBe('active');
  });

  it('tracks pins and pushes them', () => {
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    p.setPinnedSessionIds(['a']);

    expect(p.isPinned('a')).toBe(true);
    expect(p.isPinned('b')).toBe(false);
    expect(fake.typesOf('pinned').at(-1)?.sessionIds).toEqual(['a']);
  });

  it('opens the chat for a session the view clicked', () => {
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    fake.send({ type: 'openSession', sessionId: 'a' });
    expect(opened).toEqual(['a']);
  });

  it('stops pushing to a disposed view', () => {
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    fake.dispose();

    p.setSessions([session('a')]);
    expect(fake.posted).toHaveLength(0);
    expect(p.visible).toBe(false);
  });

  it('enables scripts and loads the sidebar entry', () => {
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    expect(fake.view.webview.options.enableScripts).toBe(true);
    expect(fake.view.webview.html).toContain('/ext/dist/webview/sidebar.js');
  });
});

describe('webviewHtml', () => {
  function html(entry: 'main' | 'sidebar'): string {
    const fake = fakeView();
    return webviewHtml(fake.view.webview as unknown as import('vscode').Webview, context, entry);
  }

  it('loads each entry as a module', () => {
    expect(html('main')).toContain('<script type="module"');
    expect(html('main')).toContain('/ext/dist/webview/main.js');
    expect(html('sidebar')).toContain('/ext/dist/webview/sidebar.js');
  });

  it('lets the entry pull its shared chunks: a nonce cannot cover a fetched import', () => {
    const document = html('sidebar');
    const csp = /content="([^"]+)"/.exec(document)?.[1] ?? '';
    expect(csp).toMatch(/script-src vscode-resource:\/\/test 'nonce-[0-9a-f]{32}'/);
  });

  it('gives every document its own nonce', () => {
    const nonce = (document: string): string => /'nonce-([0-9a-f]+)'/.exec(document)?.[1] ?? '';
    expect(nonce(html('main'))).not.toBe(nonce(html('main')));
  });

  it('omits the stylesheet link when the build has not produced one', () => {
    // The fake context points at a path that does not exist on disk.
    expect(html('sidebar')).not.toContain('<link rel="stylesheet"');
  });
});
