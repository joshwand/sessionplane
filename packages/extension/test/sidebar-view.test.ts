// Host half of the sessions sidebar: what SidebarViewProvider pushes across
// the bridge, when it pushes it, and what it does with what the view posts
// back. The view itself is a fake WebviewView; the rendering half lives in the
// webview package's suite.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { beforeEach, describe, expect, it } from 'vitest';

import type { SearchHit, Session } from '@sessionplane/protocol';

import { commands, window, workspace } from '../test/vscode-stub.js';

import {
  CONNECTING_STATUS,
  SCOPE_STATE_KEY,
  NO_FOLDER_MESSAGE,
  SESSION_GONE_MESSAGE,
  SIDEBAR_FOCUS_COMMAND,
  SidebarViewProvider,
  createVisibilityCatchUp,
  groupCommandTarget,
  resolveRowSession,
  rowCommandTarget,
  rowFolderPath,
  unreadIdsTarget,
  HAS_UNREAD_CONTEXT_KEY,
  type SubagentRef,
} from '../src/sidebar-view.js';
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
  /** The preserveFocus argument of every show() call, in order. */
  const shown: (boolean | undefined)[] = [];
  const view = {
    visible: true,
    description: undefined as string | undefined,
    badge: undefined as { value: number; tooltip: string } | undefined,
    show: (preserveFocus?: boolean) => {
      shown.push(preserveFocus);
      view.visible = true;
    },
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
    shown,
    send: (message: unknown) => messageListener?.(message),
    changeVisibility: (visible: boolean) => {
      view.visible = visible;
      visibilityListener?.();
    },
    dispose: () => disposeListener?.(),
    typesOf: (type: string) => posted.filter((m) => m.type === type),
  };
}

/** An ExtensionContext whose workspaceState is a map the test can read back. */
function fakeContext(seed: Record<string, unknown> = {}) {
  const stored = new Map<string, unknown>(Object.entries(seed));
  return {
    asAbsolutePath: (relative: string) => `/ext/${relative}`,
    workspaceState: {
      get: (key: string, fallback?: unknown) => stored.get(key) ?? fallback,
      update: (key: string, value: unknown) => {
        stored.set(key, value);
        return Promise.resolve();
      },
    },
    stored,
  };
}

const context = fakeContext() as unknown as import('vscode').ExtensionContext;

describe('SidebarViewProvider', () => {
  let opened: string[];
  /** Every openSession call in full, jump target included, for B43 increment 4. */
  let openedCalls: { sessionId: string; jump?: { uuid: string; cursor: string }; soft?: boolean }[];
  let pinCalls: { sessionId: string; pinned: boolean }[];
  let archiveCalls: { sessionId: string; archived: boolean }[];
  let readCalls: { sessionIds: string[]; read: boolean }[];
  let archiveGroupCalls: { projectName: string; sessionIds: string[] }[];
  let stopCalls: { sessionId: string; taskId: string }[];
  let subagentCalls: { sessionId: string; ref: SubagentRef }[];
  let searchCalls: {
    query: string;
    scope?: { projectPath?: string; sessionIds?: string[]; since?: string };
    fields?: { toolOutputs?: boolean; thinking?: boolean };
    maxHits: number;
    maxHitsPerSession: number;
  }[];
  /**
   * What `searchTranscripts` resolves or rejects with next. A function rather
   * than a fixed value because a supersede test needs the first call to
   * resolve after the second one has already been posted.
   */
  let searchAnswer: () => Promise<{ hits: SearchHit[]; stats: { filesScanned: number; filesTotal: number; elapsedMs: number; truncated: boolean } }>;

  beforeEach(() => {
    opened = [];
    openedCalls = [];
    pinCalls = [];
    archiveCalls = [];
    archiveGroupCalls = [];
    readCalls = [];
    stopCalls = [];
    subagentCalls = [];
    searchCalls = [];
    searchAnswer = () =>
      Promise.resolve({
        hits: [],
        stats: { filesScanned: 0, filesTotal: 0, elapsedMs: 0, truncated: false },
      });
    commands.executed.length = 0;
    window.warnings.length = 0;
  });

  function provider(
    forContext: import('vscode').ExtensionContext = context,
  ): SidebarViewProvider {
    return new SidebarViewProvider(forContext, {
      openSession: (sessionId, jump, soft) => {
        opened.push(sessionId);
        openedCalls.push({
          sessionId,
          ...(jump === undefined ? {} : { jump }),
          ...(soft === undefined ? {} : { soft }),
        });
      },
      setPinned: (sessionId, pinned) => pinCalls.push({ sessionId, pinned }),
      setArchived: (sessionId, archived) => archiveCalls.push({ sessionId, archived }),
      setRead: (sessionIds, read) => readCalls.push({ sessionIds, read }),
      archiveGroup: (projectName, sessionIds) => archiveGroupCalls.push({ projectName, sessionIds }),
      stopTask: (sessionId, taskId) => stopCalls.push({ sessionId, taskId }),
      openSubagent: (sessionId, ref) => subagentCalls.push({ sessionId, ref }),
      searchTranscripts: (params) => {
        searchCalls.push(params);
        return searchAnswer();
      },
    });
  }

  /** Flushes the microtask queue, which is where `runSearch`'s post lands. */
  async function flush(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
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
    // pins, archive state and scope it needs to shape the list before the list
    // arrives. The order of the others is the implementation's business.
    const types = fake.posted.map((m) => m.type);
    expect(new Set(types)).toEqual(
      new Set(['workspaceRoots', 'pinned', 'archived', 'scope', 'sessions']),
    );
    expect(types.at(-1)).toBe('sessions');
    expect(fake.typesOf('pinned')[0].sessionIds).toEqual(['a']);
    expect(fake.typesOf('archived')[0].archivedSessionIds).toEqual([]);
    expect(fake.typesOf('archived')[0].unarchivedSessionIds).toEqual([]);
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

  it('pushes the scope and remembers it in workspaceState', async () => {
    const own = fakeContext();
    const p = provider(own as unknown as import('vscode').ExtensionContext);
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);

    await p.setScope('active');
    expect(p.getScope()).toBe('active');
    expect(fake.typesOf('scope').at(-1)?.scope).toBe('active');
    expect(own.stored.get(SCOPE_STATE_KEY)).toBe('active');
  });

  it('starts on the scope the workspace was left in', () => {
    const own = fakeContext({ [SCOPE_STATE_KEY]: 'workspace' });
    const p = provider(own as unknown as import('vscode').ExtensionContext);
    expect(p.getScope()).toBe('workspace');

    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    fake.send({ type: 'ready' });
    expect(fake.typesOf('scope').at(-1)?.scope).toBe('workspace');
  });

  it('round-trips the Today scope through workspaceState', async () => {
    const own = fakeContext();
    const p = provider(own as unknown as import('vscode').ExtensionContext);
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);

    await p.setScope('today');
    expect(own.stored.get(SCOPE_STATE_KEY)).toBe('today');
    expect(fake.typesOf('scope').at(-1)?.scope).toBe('today');
    expect(
      provider(own as unknown as import('vscode').ExtensionContext).getScope(),
    ).toBe('today');
  });

  it('ignores a stored scope this build does not know', () => {
    const own = fakeContext({ [SCOPE_STATE_KEY]: 'everything-ever' });
    expect(provider(own as unknown as import('vscode').ExtensionContext).getScope()).toBe('all');
  });

  it('takes a scope the view chose, and pushes it back', () => {
    const own = fakeContext();
    const p = provider(own as unknown as import('vscode').ExtensionContext);
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    fake.send({ type: 'setScope', scope: 'active' });

    expect(p.getScope()).toBe('active');
    expect(fake.typesOf('scope').at(-1)?.scope).toBe('active');
  });

  it('hands a pin the view asked for to the host', () => {
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    fake.send({ type: 'setPinned', sessionId: 'a', pinned: true });
    fake.send({ type: 'setPinned', sessionId: 'a', pinned: false });

    expect(pinCalls).toEqual([
      { sessionId: 'a', pinned: true },
      { sessionId: 'a', pinned: false },
    ]);
  });

  it('hands an archive the view asked for to the host', () => {
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    fake.send({ type: 'setArchived', sessionId: 'a', archived: true });
    fake.send({ type: 'setArchived', sessionId: 'a', archived: false });

    expect(archiveCalls).toEqual([
      { sessionId: 'a', archived: true },
      { sessionId: 'a', archived: false },
    ]);
  });

  it('hands a setRead message to the host with its ids and read flag', () => {
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    fake.send({ type: 'setRead', sessionIds: ['a', 'b'], read: true });
    fake.send({ type: 'setRead', sessionIds: ['c'], read: false });

    expect(readCalls).toEqual([
      { sessionIds: ['a', 'b'], read: true },
      { sessionIds: ['c'], read: false },
    ]);
  });

  it('hands a bulk archiveGroup the view asked for to the host, ids and project name both', () => {
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    fake.send({ type: 'archiveGroup', projectName: 'alpha', sessionIds: ['a', 'b'] });

    expect(archiveGroupCalls).toEqual([{ projectName: 'alpha', sessionIds: ['a', 'b'] }]);
  });

  it('hands a stop from a nested task row to the host, session and task both', () => {
    // The stop control on a task row is the only route to sessions.stopTask
    // from the sidebar, and the RPC takes both ids, so both have to survive
    // the trip across the bridge.
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    fake.send({ type: 'stopTask', sessionId: 'a', taskId: 't1' });

    expect(stopCalls).toEqual([{ sessionId: 'a', taskId: 't1' }]);
  });

  it('tells the view about a stop that was refused, which is all it ever hears back', () => {
    // Success is silent — the session update carrying the stopped state is the
    // answer — so a refusal that stayed silent too left the row's stop control
    // disabled with nothing coming to hand it back.
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    fake.posted.length = 0;
    p.taskStopFailed('a', 't1', 'that task is no longer running');

    expect(fake.typesOf('taskStopFailed')).toEqual([
      { type: 'taskStopFailed', sessionId: 'a', taskId: 't1', message: 'that task is no longer running' },
    ]);
  });

  it('hands a read-only task row to the host as a subagent to read', () => {
    // A sidecar is addressed by either identifier and named by the row's own
    // title, so all three have to survive the trip across the bridge.
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    fake.send({
      type: 'openSubagent',
      sessionId: 'a',
      label: 'map the store',
      agentId: 'a1010101010101010',
      toolUseId: 'toolu_with_meta',
    });
    fake.send({ type: 'openSubagent', sessionId: 'a', label: 'run the build' });

    expect(subagentCalls).toEqual([
      {
        sessionId: 'a',
        ref: {
          label: 'map the store',
          agentId: 'a1010101010101010',
          toolUseId: 'toolu_with_meta',
        },
      },
      { sessionId: 'a', ref: { label: 'run the build' } },
    ]);
    // A subagent row is not a session row: nothing opened a session chat.
    expect(opened).toEqual([]);
  });

  it('counts the sessions waiting on the user into the activity-bar badge', () => {
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    expect(fake.view.badge).toBeUndefined();

    p.setSessions([session('a', { status: 'needs-input' }), session('b')]);
    expect(fake.view.badge).toEqual({ value: 1, tooltip: '1 session needs you' });

    p.upsert(session('b', { status: 'needs-input' }));
    expect(fake.view.badge).toEqual({ value: 2, tooltip: '2 sessions need you' });

    // Nothing waiting clears the badge rather than drawing a zero.
    p.upsert(session('a', { status: 'running' }));
    p.upsert(session('b', { status: 'running' }));
    expect(fake.view.badge).toBeUndefined();
  });

  it('drops a session the daemon says is gone, and says whether it held it', () => {
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    p.setSessions([session('a', { status: 'needs-input' }), session('b')]);

    expect(p.remove('a')).toBe(true);
    expect(fake.typesOf('sessionRemoved').at(-1)?.sessionId).toBe('a');
    // The badge is recounted without it, and the held list no longer carries it.
    expect(fake.view.badge).toBeUndefined();
    fake.posted.length = 0;
    p.refreshView();
    expect((fake.typesOf('sessions')[0].sessions as Session[]).map((s) => s.sessionId)).toEqual([
      'b',
    ]);

    expect(p.remove('gone')).toBe(false);
  });

  it('drops a pinned session the daemon removed, badge and pin together', () => {
    // What the host does with a session.removed for a pinned row: the row
    // leaves the list, the needs-you count is taken again without it, and the
    // pin the host prunes in response no longer names it.
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    p.setPinnedSessionIds(['a', 'b']);
    p.setSessions([session('a', { status: 'needs-input' }), session('b', { status: 'needs-input' })]);
    expect(fake.view.badge).toEqual({ value: 2, tooltip: '2 sessions need you' });

    expect(p.remove('a')).toBe(true);
    expect(fake.view.badge).toEqual({ value: 1, tooltip: '1 session needs you' });
    // The host's pin bookkeeping is a separate push, as it is in the event handler.
    p.setPinnedSessionIds(['b']);
    expect(p.isPinned('a')).toBe(false);
    expect(fake.typesOf('pinned').at(-1)?.sessionIds).toEqual(['b']);

    fake.posted.length = 0;
    p.refreshView();
    expect((fake.typesOf('sessions')[0].sessions as Session[]).map((s) => s.sessionId)).toEqual([
      'b',
    ]);
  });

  it('drops the list a status stands in for, and the badge counted from it', () => {
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    p.setSessions([session('a', { status: 'needs-input' }), session('b')]);
    expect(fake.view.badge).toEqual({ value: 1, tooltip: '1 session needs you' });

    // The daemon went away: what the host was holding describes nothing now,
    // so a badge counted from it would assert a number nothing backs.
    p.setMessage('Reconnecting to daemon…');
    expect(fake.view.badge).toBeUndefined();
    expect(p.getSession('a')).toBeUndefined();

    // And the list that comes back on reconnect is the daemon's, not a merge
    // with the one from before the disconnect.
    fake.posted.length = 0;
    p.setSessions([session('c')]);
    expect((fake.typesOf('sessions')[0].sessions as Session[]).map((s) => s.sessionId)).toEqual([
      'c',
    ]);
  });

  it('asks the view to reveal its search field, showing the view it posts to', async () => {
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    await p.focusSearch();
    expect(fake.typesOf('focusSearch')).toHaveLength(1);
    // A view behind another one in the container would never see the field.
    expect(fake.shown).toEqual([false]);
    expect(commands.executed).toEqual([]);
  });

  it('reveals a closed view first, and delivers the search on its handshake', async () => {
    const p = provider();
    const fake = fakeView();
    // The palette can reach the command with the sidebar never opened, so
    // there is no view to post to and the reveal has to make one.
    const revealed: string[] = [];
    commands.executeCommand = (command: string): Promise<unknown> => {
      revealed.push(command);
      p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
      return Promise.resolve(undefined);
    };
    try {
      await p.focusSearch();
    } finally {
      commands.executeCommand = (command: string, ...args: unknown[]) => {
        commands.executed.push({ command, args });
        return Promise.resolve(undefined);
      };
    }
    expect(revealed).toEqual([SIDEBAR_FOCUS_COMMAND]);
    // Nothing is posted to a view that has not said it is listening, so the
    // request waits for the handshake the fresh view opens with.
    expect(fake.typesOf('focusSearch')).toHaveLength(0);
    fake.send({ type: 'ready' });
    expect(fake.typesOf('focusSearch')).toHaveLength(1);
    // And it is spent: the next view to resolve does not inherit it.
    fake.send({ type: 'ready' });
    expect(fake.typesOf('focusSearch')).toHaveLength(1);
  });

  it('hands out the session behind a row command', () => {
    const p = provider();
    p.setSessions([session('a')]);
    expect(p.getSession('a')?.transcriptPath).toBe('/transcripts/a.jsonl');
    expect(p.getSession('nope')).toBeUndefined();
  });

  it('pushes the workspace roots again when the folders change', () => {
    let fire: (() => void) | undefined;
    const previousListener = workspace.onDidChangeWorkspaceFolders;
    const previousFolders = workspace.workspaceFolders;
    workspace.onDidChangeWorkspaceFolders = (listener: () => void) => {
      fire = listener;
      return { dispose: () => undefined };
    };
    workspace.workspaceFolders = [{ uri: { fsPath: '/repos/alpha' } }];
    try {
      const p = provider();
      const fake = fakeView();
      p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
      fake.send({ type: 'ready' });
      expect(fake.typesOf('workspaceRoots').at(-1)?.roots).toEqual(['/repos/alpha']);

      workspace.workspaceFolders = [{ uri: { fsPath: '/repos/alpha' } }, { uri: { fsPath: '/repos/beta' } }];
      fire?.();
      expect(fake.typesOf('workspaceRoots').at(-1)?.roots).toEqual([
        '/repos/alpha',
        '/repos/beta',
      ]);
      // And the handshake answers with the new roots, not the ones the window
      // opened with.
      fake.posted.length = 0;
      fake.send({ type: 'ready' });
      expect(fake.typesOf('workspaceRoots')[0].roots).toEqual(['/repos/alpha', '/repos/beta']);
    } finally {
      workspace.onDidChangeWorkspaceFolders = previousListener;
      workspace.workspaceFolders = previousFolders;
    }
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

  it('tracks archived sessions and pushes both lists', () => {
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    p.setArchivedSessionIds(['a'], ['c']);

    expect(p.isArchived('a')).toBe(true);
    expect(p.isArchived('b')).toBe(false);
    expect(p.isArchived('c')).toBe(false);
    const pushed = fake.typesOf('archived').at(-1);
    expect(pushed?.archivedSessionIds).toEqual(['a']);
    expect(pushed?.unarchivedSessionIds).toEqual(['c']);
  });

  it('opens the chat for a session the view clicked', () => {
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    fake.send({ type: 'openSession', sessionId: 'a' });
    expect(opened).toEqual(['a']);
  });

  it('forwards a search hit jump target to the host, the core jump path (B43 increment 4)', () => {
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    fake.send({
      type: 'openSession',
      sessionId: 'a',
      jump: { uuid: 'rec-1', cursor: '4096' },
    });
    expect(openedCalls).toEqual([{ sessionId: 'a', jump: { uuid: 'rec-1', cursor: '4096' } }]);
  });

  it('carries no jump target for a plain open', () => {
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    fake.send({ type: 'openSession', sessionId: 'a' });
    expect(openedCalls).toEqual([{ sessionId: 'a' }]);
  });

  it('forwards a soft-open request from an ordinary session row', () => {
    const p = provider();
    const fake = fakeView();
    p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
    fake.send({ type: 'openSession', sessionId: 'a', soft: true });
    expect(openedCalls).toEqual([{ sessionId: 'a', soft: true }]);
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

  describe('transcript search (B43 increment 3)', () => {
    it('runs sessions.search through the handler and posts the answer back on the requestId', async () => {
      const hit: SearchHit = {
        sessionId: 'a',
        projectPath: '/repos/alpha',
        sessionTitle: 'session a',
        uuid: 'u1',
        field: 'assistant',
        snippet: 'the answer is here',
        ranges: [[4, 6]],
        cursor: '10',
        score: 1,
      };
      searchAnswer = () =>
        Promise.resolve({
          hits: [hit],
          stats: { filesScanned: 3, filesTotal: 3, elapsedMs: 12, truncated: false },
        });
      const p = provider();
      const fake = fakeView();
      p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
      fake.posted.length = 0;
      fake.send({
        type: 'searchTranscripts',
        requestId: 'r1',
        query: 'rpc',
        scope: { sessionIds: ['a'] },
        maxHits: 200,
        maxHitsPerSession: 5,
      });
      await flush();

      expect(searchCalls).toEqual([
        { query: 'rpc', scope: { sessionIds: ['a'] }, maxHits: 200, maxHitsPerSession: 5 },
      ]);
      const results = fake.typesOf('searchResults');
      expect(results).toHaveLength(1);
      expect(results[0].requestId).toBe('r1');
      expect(results[0].query).toBe('rpc');
      expect(results[0].hits).toEqual([hit]);
      expect(results[0].stats).toEqual({
        filesScanned: 3,
        filesTotal: 3,
        elapsedMs: 12,
        truncated: false,
      });
    });

    it('sends no scope key at all when the request carried none', async () => {
      const p = provider();
      const fake = fakeView();
      p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
      fake.send({
        type: 'searchTranscripts',
        requestId: 'r1',
        query: 'rpc',
        maxHits: 200,
        maxHitsPerSession: 5,
      });
      await flush();

      expect(searchCalls[0]).not.toHaveProperty('scope');
    });

    it('forwards the field toggles (B43 increment 5) to the handler unchanged', async () => {
      const p = provider();
      const fake = fakeView();
      p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
      fake.send({
        type: 'searchTranscripts',
        requestId: 'r1',
        query: 'rpc',
        fields: { toolOutputs: true, thinking: false },
        maxHits: 200,
        maxHitsPerSession: 5,
      });
      await flush();

      expect(searchCalls[0]).toMatchObject({ fields: { toolOutputs: true, thinking: false } });
    });

    it('sends no fields key at all when the request carried none', async () => {
      const p = provider();
      const fake = fakeView();
      p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
      fake.send({
        type: 'searchTranscripts',
        requestId: 'r1',
        query: 'rpc',
        maxHits: 200,
        maxHitsPerSession: 5,
      });
      await flush();

      expect(searchCalls[0]).not.toHaveProperty('fields');
    });

    it('posts searchFailed, not a thrown error, when the handler rejects', async () => {
      searchAnswer = () => Promise.reject(new Error('not connected to the SessionPlane daemon'));
      const p = provider();
      const fake = fakeView();
      p.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
      fake.posted.length = 0;
      fake.send({
        type: 'searchTranscripts',
        requestId: 'r1',
        query: 'rpc',
        maxHits: 200,
        maxHitsPerSession: 5,
      });
      await flush();

      const failures = fake.typesOf('searchFailed');
      expect(failures).toHaveLength(1);
      expect(failures[0]).toMatchObject({
        requestId: 'r1',
        query: 'rpc',
        message: 'not connected to the SessionPlane daemon',
      });
      expect(fake.typesOf('searchResults')).toHaveLength(0);
    });

    it('answers each request on its own requestId, in whatever order the handler settles them', async () => {
      let resolveFirst: (() => void) | undefined;
      let firstCall = true;
      const p = provider();
      p.dispose();
      const own = new SidebarViewProvider(context, {
        openSession: () => {},
        setPinned: () => {},
        stopTask: () => {},
        openSubagent: () => {},
        searchTranscripts: (params) => {
          searchCalls.push(params);
          if (firstCall) {
            firstCall = false;
            return new Promise((resolve) => {
              resolveFirst = () =>
                resolve({
                  hits: [],
                  stats: { filesScanned: 1, filesTotal: 1, elapsedMs: 1, truncated: false },
                });
            });
          }
          return Promise.resolve({
            hits: [],
            stats: { filesScanned: 2, filesTotal: 2, elapsedMs: 2, truncated: false },
          });
        },
      });
      const fake = fakeView();
      own.resolveWebviewView(fake.view as unknown as import('vscode').WebviewView);
      fake.posted.length = 0;
      fake.send({ type: 'searchTranscripts', requestId: 'r1', query: 'a', maxHits: 1, maxHitsPerSession: 1 });
      fake.send({ type: 'searchTranscripts', requestId: 'r2', query: 'b', maxHits: 1, maxHitsPerSession: 1 });
      await flush();
      // The second (newer) request settled first, since the first is still held open.
      expect(fake.typesOf('searchResults').map((m) => m.requestId)).toEqual(['r2']);
      resolveFirst?.();
      await flush();
      expect(fake.typesOf('searchResults').map((m) => m.requestId)).toEqual(['r2', 'r1']);
    });
  });
});

describe('webviewHtml', () => {
  function html(entry: 'main' | 'sidebar' | 'settings'): string {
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
    expect(html('settings')).toContain('/ext/dist/webview/settings.js');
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

  it('keeps img-src to the extension origin and data URIs for every entry', () => {
    expect(/img-src ([^;]+)/.exec(cspOf(html('main')))?.[1]).toBe('vscode-resource://test data:');
    expect(/img-src ([^;]+)/.exec(cspOf(html('sidebar')))?.[1]).toBe('vscode-resource://test data:');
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

describe('rowCommandTarget', () => {
  it('reads the context object a native webview menu hands the command', () => {
    expect(rowCommandTarget({ webviewSection: 'sessionplaneSession', sessionId: 'a' })).toEqual({
      sessionId: 'a',
      projectPath: undefined,
    });
    expect(rowCommandTarget({ webviewSection: 'sessionplaneProject', projectPath: '/repos/alpha' })).toEqual(
      { sessionId: undefined, projectPath: '/repos/alpha' },
    );
  });

  it('also takes a bare session id, which is how other code invokes them', () => {
    expect(rowCommandTarget('a')).toEqual({ sessionId: 'a', projectPath: undefined });
  });

  it('names nothing for an argument that names nothing', () => {
    // A palette invocation passes no argument at all, and a menu contribution
    // pointed at the wrong row would pass the wrong shape.
    for (const argument of [undefined, null, 42, {}, { sessionId: 7 }]) {
      expect(rowCommandTarget(argument)).toEqual({ sessionId: undefined, projectPath: undefined });
    }
  });
});

describe('groupCommandTarget', () => {
  it('reads the project name and session ids a group row’s native menu hands the command', () => {
    expect(
      groupCommandTarget({
        webviewSection: 'sessionplaneProject',
        projectName: 'alpha',
        sessionIds: ['a', 'b'],
      }),
    ).toEqual({ projectName: 'alpha', sessionIds: ['a', 'b'] });
  });

  it('drops anything in sessionIds that is not a string, rather than passing it through', () => {
    expect(
      groupCommandTarget({ projectName: 'alpha', sessionIds: ['a', 7, null, 'b'] }),
    ).toEqual({ projectName: 'alpha', sessionIds: ['a', 'b'] });
  });

  it('names nothing for an argument that names nothing', () => {
    for (const argument of [undefined, null, 42, {}, { sessionIds: 'not-an-array' }]) {
      expect(groupCommandTarget(argument)).toEqual({ projectName: undefined, sessionIds: [] });
    }
  });
});

describe('unreadIdsTarget', () => {
  it('reads the unread ids off a group context and drops non-strings', () => {
    expect(unreadIdsTarget({ unreadSessionIds: ['a', 7, 'b'] })).toEqual(['a', 'b']);
  });

  it('names nothing for an argument that names nothing', () => {
    for (const argument of [undefined, null, 42, {}, { unreadSessionIds: 'x' }]) {
      expect(unreadIdsTarget(argument)).toEqual([]);
    }
  });
});

describe('the Mark Read menu contributions', () => {
  const manifest = JSON.parse(readFileSync(join(EXTENSION_ROOT, 'package.json'), 'utf8')) as {
    contributes: {
      commands: { command: string; title: string }[];
      menus: Record<string, { command: string; when: string; group?: string }[]>;
    };
  };
  const menus = manifest.contributes.menus;
  const whenOf = (menu: string, command: string): string =>
    menus[menu].find((item) => item.command === command)?.when ?? '';

  it('contributes the four commands and hides the context-only ones from the palette', () => {
    const known = new Set(manifest.contributes.commands.map((c) => c.command));
    for (const command of [
      'sessionplane.markSessionRead',
      'sessionplane.markSessionUnread',
      'sessionplane.markProjectSessionsRead',
      'sessionplane.markAllSessionsRead',
    ]) {
      expect(known.has(command), command).toBe(true);
    }
    for (const command of [
      'sessionplane.markSessionRead',
      'sessionplane.markSessionUnread',
      'sessionplane.markProjectSessionsRead',
    ]) {
      expect(whenOf('commandPalette', command), command).toBe('false');
    }
    expect(whenOf('commandPalette', 'sessionplane.markAllSessionsRead')).toBe(HAS_UNREAD_CONTEXT_KEY);
  });

  it('offers Mark Read on unread rows and Mark Unread on read rows, neither when unknown', () => {
    expect(whenOf('webview/context', 'sessionplane.markSessionRead')).toContain(
      "sessionplaneReadState == 'unread'",
    );
    expect(whenOf('webview/context', 'sessionplane.markSessionUnread')).toContain(
      "sessionplaneReadState == 'read'",
    );
  });

  it('offers group Mark All Read only on a group with unread sessions', () => {
    const when = whenOf('webview/context', 'sessionplane.markProjectSessionsRead');
    expect(when).toContain("webviewSection == 'sessionplaneProject'");
    expect(when).toContain('sessionplaneHasUnread');
  });

  it('puts overflow Mark All Read in the overflow menu, shown only while something is unread', () => {
    const item = menus['view/title'].find((i) => i.command === 'sessionplane.markAllSessionsRead');
    expect(item?.when).toBe(`view == sessionplane.sessions && ${HAS_UNREAD_CONTEXT_KEY}`);
    expect(item?.group?.startsWith('navigation')).toBe(false);
  });
});

describe('unread tracking on the provider', () => {
  it('lists unread ids and publishes the hasUnread context key as the list changes', () => {
    commands.executed.length = 0;
    const p = new SidebarViewProvider(context, {} as never);
    p.setSessions([session('a', { unread: true }), session('b', { unread: false }), session('c')]);
    expect(p.unreadSessionIds()).toEqual(['a']);
    const last = (): unknown =>
      commands.executed.filter((c) => c.args[0] === HAS_UNREAD_CONTEXT_KEY).at(-1)?.args[1];
    expect(last()).toBe(true);
    p.setSessions([session('b', { unread: false })]);
    expect(p.unreadSessionIds()).toEqual([]);
    expect(last()).toBe(false);
  });
});

describe('resolveRowSession', () => {
  beforeEach(() => {
    window.warnings.length = 0;
  });

  function view(sessions: Session[]) {
    return { getSession: (id: string) => sessions.find((s) => s.sessionId === id) };
  }

  it('hands back the session a row named', () => {
    const found = resolveRowSession(view([session('a')]), { sessionId: 'a' });
    expect(found?.sessionId).toBe('a');
    expect(window.warnings).toEqual([]);
  });

  it('reports a session that is gone the same way whatever asked for it', () => {
    // The row outlived the session: the point is that every caller says "that
    // session is gone" rather than its own feature's complaint — a merge
    // command blaming a missing worktree branch for a missing session sends
    // the user looking in the wrong place.
    expect(resolveRowSession(view([]), { sessionId: 'a' })).toBeUndefined();
    expect(resolveRowSession(view([session('b')]), 'a')).toBeUndefined();
    expect(resolveRowSession(view([session('b')]), undefined)).toBeUndefined();
    expect(window.warnings).toEqual([
      SESSION_GONE_MESSAGE,
      SESSION_GONE_MESSAGE,
      SESSION_GONE_MESSAGE,
    ]);
  });
});

describe('rowFolderPath', () => {
  beforeEach(() => {
    window.warnings.length = 0;
  });

  function view(sessions: Session[]) {
    return { getSession: (id: string) => sessions.find((s) => s.sessionId === id) };
  }

  it('takes a project row at its word', () => {
    expect(
      rowFolderPath(view([]), { webviewSection: 'sessionplaneProject', projectPath: '/repos/alpha' }),
    ).toBe('/repos/alpha');
    expect(window.warnings).toEqual([]);
  });

  it('answers a worktree session with its checkout, not with the project', () => {
    // The worktree is where that session's edits are landing, which is what a
    // reveal from its row has to show.
    const sessions = [
      session('a', {
        project: { rootPath: '/repos/alpha', name: 'alpha' },
        worktreePath: '/repos/alpha/.claude/worktrees/wt-x',
      }),
    ];
    expect(rowFolderPath(view(sessions), { sessionId: 'a' })).toBe(
      '/repos/alpha/.claude/worktrees/wt-x',
    );
  });

  it('falls back to the project a plain session belongs to', () => {
    const sessions = [session('a', { project: { rootPath: '/repos/alpha', name: 'alpha' } })];
    expect(rowFolderPath(view(sessions), { sessionId: 'a' })).toBe('/repos/alpha');
  });

  it('says so rather than guessing when the row names no folder', () => {
    expect(rowFolderPath(view([]), { sessionId: 'gone' })).toBeUndefined();
    expect(window.warnings).toEqual([SESSION_GONE_MESSAGE]);

    window.warnings.length = 0;
    const sessions = [session('a', { project: { rootPath: '', name: '' } })];
    expect(rowFolderPath(view(sessions), { sessionId: 'a' })).toBeUndefined();
    expect(window.warnings).toEqual([NO_FOLDER_MESSAGE]);
  });

  it('treats an empty path as the absence it is, on either kind of row', () => {
    // An empty string reaching Uri.file names the process's own working
    // directory, which is a folder nobody asked for.
    expect(
      rowFolderPath(view([]), { webviewSection: 'sessionplaneProject', projectPath: '' }),
    ).toBeUndefined();
    expect(window.warnings).toEqual([NO_FOLDER_MESSAGE]);

    // And an empty worktree path is not a worktree: the project it belongs to
    // is still the answer, which `??` would have skipped past.
    window.warnings.length = 0;
    const sessions = [
      session('a', { project: { rootPath: '/repos/alpha', name: 'alpha' }, worktreePath: '' }),
    ];
    expect(rowFolderPath(view(sessions), { sessionId: 'a' })).toBe('/repos/alpha');
    expect(window.warnings).toEqual([]);
  });
});

// The native context menus themselves cannot be exercised outside the
// extension host, so what is checked here is the wiring either side of them:
// every command a menu names exists, and the sections the when-clauses match
// on are the ones the webview writes into its rows.
describe('the webview/context menu contributions', () => {
  const manifest = JSON.parse(
    readFileSync(join(EXTENSION_ROOT, 'package.json'), 'utf8'),
  ) as {
    contributes: {
      commands: { command: string }[];
      menus: Record<string, { command: string; when: string }[]>;
    };
  };
  const menu = manifest.contributes.menus['webview/context'];

  it('names only commands the extension contributes', () => {
    const known = new Set(manifest.contributes.commands.map((c) => c.command));
    for (const item of menu) expect(known.has(item.command), item.command).toBe(true);
  });

  it('matches on the sections the sidebar rows carry', () => {
    const sections = new Set(
      menu.map((item) => /webviewSection == '([^']+)'/.exec(item.when)?.[1]),
    );
    expect(sections).toEqual(new Set(['sessionplaneSession', 'sessionplaneProject']));
  });

  it('offers pin and unpin on opposite sides of the same fact', () => {
    const whenOf = (command: string): string =>
      menu.find((item) => item.command === command)?.when ?? '';
    expect(whenOf('sessionplane.pinSession')).toContain('!sessionplanePinned');
    expect(whenOf('sessionplane.unpinSession')).toContain('&& sessionplanePinned');
  });

  it('offers archive and unarchive on opposite sides of the same fact', () => {
    const whenOf = (command: string): string =>
      menu.find((item) => item.command === command)?.when ?? '';
    expect(whenOf('sessionplane.archiveSession')).toContain('!sessionplaneArchived');
    expect(whenOf('sessionplane.unarchiveSession')).toContain('&& sessionplaneArchived');
  });

  it('offers the bulk archive command only on an archivable group row', () => {
    const whenOf = (command: string): string =>
      menu.find((item) => item.command === command)?.when ?? '';
    const when = whenOf('sessionplane.archiveProjectSessions');
    expect(when).toContain("webviewSection == 'sessionplaneProject'");
    expect(when).toContain('sessionplaneArchivable');
  });

  it('keeps the bulk archive command out of the command palette', () => {
    const palette = manifest.contributes.menus.commandPalette;
    expect(palette.find((item) => item.command === 'sessionplane.archiveProjectSessions')?.when).toBe(
      'false',
    );
  });

  it('offers the worktree commands only where there is a worktree', () => {
    for (const command of ['sessionplane.worktreeMerge', 'sessionplane.worktreeRemove']) {
      expect(menu.find((item) => item.command === command)?.when).toContain('sessionplaneWorktree');
    }
  });

  it('offers the folder commands on both kinds of row', () => {
    // A project row and a session row both stand for a directory, and both are
    // places the user reaches for Finder or a second window from.
    for (const command of ['sessionplane.revealInFinder', 'sessionplane.openInNewWindow']) {
      const sections = menu
        .filter((item) => item.command === command)
        .map((item) => /webviewSection == '([^']+)'/.exec(item.when)?.[1]);
      expect(new Set(sections), command).toEqual(new Set(['sessionplaneSession', 'sessionplaneProject']));
    }
  });

  it('keeps the folder commands out of the palette, where they would name nothing', () => {
    const palette = manifest.contributes.menus.commandPalette;
    for (const command of ['sessionplane.revealInFinder', 'sessionplane.openInNewWindow']) {
      expect(palette.find((item) => item.command === command)?.when, command).toBe('false');
    }
  });

  it('keeps the tree-only menus from surviving the TreeView they belonged to', () => {
    expect(manifest.contributes.menus['view/item/context']).toBeUndefined();
  });

  it('keeps the command ids the smoke suite asserts', () => {
    const known = new Set(manifest.contributes.commands.map((c) => c.command));
    for (const command of [
      'sessionplane.refreshSessions',
      'sessionplane.revealTranscript',
      'sessionplane.copySessionId',
    ]) {
      expect(known.has(command), command).toBe(true);
    }
  });
});

describe('createVisibilityCatchUp', () => {
  it('catches up once when the view becomes visible, and not when it hides', () => {
    let listener: ((e: { visible: boolean }) => void) | undefined;
    let disposed = false;
    const view = {
      onDidChangeVisibility(l: (e: { visible: boolean }) => void) {
        listener = l;
        return {
          dispose: () => {
            disposed = true;
          },
        };
      },
    };
    let refreshes = 0;
    const subscription = createVisibilityCatchUp(view, () => {
      refreshes += 1;
    });
    listener?.({ visible: false });
    expect(refreshes).toBe(0);
    listener?.({ visible: true });
    expect(refreshes).toBe(1);
    subscription.dispose();
    expect(disposed).toBe(true);
  });

  it('reads the visibility off the view when the event carries none, as a WebviewView does', () => {
    let listener: ((e: undefined) => void) | undefined;
    const view = {
      visible: false,
      onDidChangeVisibility(l: (e: undefined) => void) {
        listener = l;
        return { dispose: () => undefined };
      },
    };
    let refreshes = 0;
    createVisibilityCatchUp(view, () => {
      refreshes += 1;
    });
    listener?.(undefined);
    expect(refreshes).toBe(0);
    view.visible = true;
    listener?.(undefined);
    expect(refreshes).toBe(1);
  });
});
