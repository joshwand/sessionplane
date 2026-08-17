// Host half of the sessions sidebar: what SidebarViewProvider pushes across
// the bridge, when it pushes it, and what it does with what the view posts
// back. The view itself is a fake WebviewView; the rendering half lives in the
// webview package's suite.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { beforeEach, describe, expect, it } from 'vitest';

import type { Session } from '@vsagent/protocol';

import { CONNECTING_STATUS, SidebarViewProvider } from '../src/sidebar-view.js';
import { WEBVIEW_DIST_DIR, webviewHtml } from '../src/webview-html.js';

/** Root of the extension package, where the build writes dist/. */
const EXTENSION_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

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

    // What matters is that nothing is left out, and that the list comes last —
    // it stands in the same slot as the status push, so the view has the roots,
    // pins and scope it needs to shape the list before the list arrives. The
    // order of the other three is the implementation's business.
    const types = fake.posted.map((m) => m.type);
    expect(new Set(types)).toEqual(new Set(['workspaceRoots', 'pinned', 'scope', 'sessions']));
    expect(types.at(-1)).toBe('sessions');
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

  it('serves a re-resolved view, and a late dispose of the old one does not deafen it', () => {
    // Closing the sidebar and opening it again resolves a second view. The
    // first view's dispose can arrive after that, and must take only its own
    // listeners with it.
    const p = provider();
    const first = fakeView();
    p.resolveWebviewView(first.view as unknown as import('vscode').WebviewView);

    const second = fakeView();
    p.resolveWebviewView(second.view as unknown as import('vscode').WebviewView);
    first.dispose();

    second.posted.length = 0;
    second.send({ type: 'ready' });
    expect(second.typesOf('status')).toHaveLength(1);

    p.setSessions([session('a')]);
    expect(second.typesOf('sessions')).toHaveLength(1);

    second.changeVisibility(false);
    second.changeVisibility(true);
    expect(second.typesOf('sessions')).toHaveLength(2);

    second.send({ type: 'openSession', sessionId: 'a' });
    expect(opened).toEqual(['a']);

    // The replaced view is not written to at all.
    expect(first.posted.filter((m) => m.type === 'sessions')).toHaveLength(0);
  });

  it('serves a view resolved after the previous one disposed', () => {
    const p = provider();
    const first = fakeView();
    p.resolveWebviewView(first.view as unknown as import('vscode').WebviewView);
    first.dispose();
    expect(p.visible).toBe(false);

    const second = fakeView();
    p.resolveWebviewView(second.view as unknown as import('vscode').WebviewView);
    p.setSessions([session('a')]);
    expect(second.typesOf('sessions')).toHaveLength(1);
    expect(p.visible).toBe(true);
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

  function cspOf(document: string): string {
    return /content="([^"]+)"/.exec(document)?.[1] ?? '';
  }

  it('loads each entry as a module', () => {
    expect(html('main')).toContain('<script type="module"');
    expect(html('main')).toContain('/ext/dist/webview/main.js');
    expect(html('sidebar')).toContain('/ext/dist/webview/sidebar.js');
  });

  it("lets the entry pull its shared chunks through 'strict-dynamic'", () => {
    const csp = cspOf(html('sidebar'));
    expect(csp).toMatch(/script-src 'nonce-[0-9a-f]{32}' 'strict-dynamic'/);
  });

  it('keeps the extension dist out of script-src, so no unnonced script can run', () => {
    // localResourceRoots is the whole dist directory — extension.js and the
    // daemon bundle included — and this same document serves the chat panel,
    // which renders sanitized markdown. Naming that origin in script-src would
    // let an injected <script src> from it execute.
    const csp = cspOf(html('main'));
    const scriptSrc = /script-src ([^;]+)/.exec(csp)?.[1] ?? '';
    expect(scriptSrc).not.toContain('vscode-resource://test');
    expect(csp).toContain("default-src 'none'");
    // Styles and images still load from the extension's own resource origin.
    expect(csp).toContain('style-src vscode-resource://test');
    expect(csp).toContain('img-src vscode-resource://test');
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

// The tests above prove the document's shape against invented paths. This one
// proves the paths are real: the entry the host names, and every hashed chunk
// that entry imports, have to be in the dist the extension actually ships. A
// missing chunk renders as a blank webview and nothing else catches it.
describe('the built webview dist the document points at', () => {
  const distDir = join(EXTENSION_ROOT, WEBVIEW_DIST_DIR);
  const relativeImport = /(?:from|import)\s*["'](\.\/[^"']+)["']/g;

  for (const entry of ['main', 'sidebar'] as const) {
    it(`holds ${entry}.js and every chunk it imports`, () => {
      const entryPath = join(distDir, `${entry}.js`);
      expect(existsSync(entryPath), `${entryPath} is missing — run the extension build`).toBe(true);

      const source = readFileSync(entryPath, 'utf8');
      const chunks = [...source.matchAll(relativeImport)].map((match) => match[1]);
      for (const chunk of chunks) {
        expect(existsSync(join(distDir, chunk)), `${entry}.js imports missing ${chunk}`).toBe(true);
      }
    });
  }
});
