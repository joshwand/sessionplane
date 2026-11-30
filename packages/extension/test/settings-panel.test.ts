import { afterEach, describe, expect, it } from 'vitest';

import type { SettingsHostMessage, SettingsScope } from '@sessionplane/session-view';

import { SettingsPanel, VsCodeSettingsStorage } from '../src/settings-panel.js';
import { env, window, workspace } from './vscode-stub.js';

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  return { promise: new Promise<T>((next) => { resolve = next; }), resolve };
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
}

interface FakePanel {
  viewColumn: number;
  posted: SettingsHostMessage[];
  reveals: number;
  receive(message: unknown): void;
  webview: Record<string, unknown>;
  reveal(): void;
  dispose(): void;
  onDidDispose(listener: () => void): { dispose(): void };
}

function fakePanel(): FakePanel {
  let receiver: ((message: unknown) => void) | undefined;
  const disposed: (() => void)[] = [];
  const panel: FakePanel = {
    viewColumn: 1,
    posted: [],
    reveals: 0,
    receive: (message) => receiver?.(message),
    webview: {
      html: '',
      postMessage: (message: SettingsHostMessage) => {
        panel.posted.push(message);
        return Promise.resolve(true);
      },
      onDidReceiveMessage: (listener: (message: unknown) => void) => {
        receiver = listener;
        return { dispose: () => undefined };
      },
      asWebviewUri: (uri: { fsPath: string }) => `vscode-webview://${uri.fsPath}`,
      cspSource: 'vscode-webview://host',
    },
    reveal: () => { panel.reveals += 1; },
    dispose: () => { for (const listener of disposed) listener(); },
    onDidDispose: (listener) => { disposed.push(listener); return { dispose: () => undefined }; },
  };
  return panel;
}

function snapshot(scope: SettingsScope, requestId: string): SettingsHostMessage {
  return { type: 'settingsSnapshot', requestId, baseline: requestId, snapshot: { scope, availableScopes: [{ kind: 'user' }], profiles: [], environment: [], primaryProfiles: {} } };
}

const originalCreatePanel = window.createWebviewPanel;
const originalConfiguration = workspace.getConfiguration;
const originalFolders = workspace.workspaceFolders;
const workspaceApi = workspace as unknown as { onDidChangeConfiguration?: (listener: () => void) => { dispose(): void } };
const originalConfigurationChange = workspaceApi.onDidChangeConfiguration;

function noConfigurationChange(): { dispose(): void } { return { dispose: () => undefined }; }

afterEach(() => {
  window.createWebviewPanel = originalCreatePanel;
  workspace.getConfiguration = originalConfiguration;
  workspace.workspaceFolders = originalFolders;
  workspaceApi.onDidChangeConfiguration = originalConfigurationChange ?? noConfigurationChange;
});

describe('settings panel host adapter', () => {
  it('uses one panel per window and focuses it when reopened', () => {
    const panel = fakePanel();
    let created = 0;
    window.createWebviewPanel = (() => { created += 1; return panel; }) as never;
    workspaceApi.onDidChangeConfiguration = noConfigurationChange;
    const settings = new SettingsPanel({ asAbsolutePath: (path: string) => `/extension/${path}`, secrets: { onDidChange: () => ({ dispose: () => undefined }) } } as never, {} as never);

    settings.show();
    settings.show();

    expect(created).toBe(1);
    expect(panel.reveals).toBe(1);
    settings.dispose();
  });

  it('does not apply workspace or folder values to a user-scope effective object', () => {
    workspace.getConfiguration = (() => ({
      inspect: () => ({
        defaultValue: { shared: { default: true }, defaultOnly: 'default' },
        globalValue: { shared: { user: true }, userOnly: 'user' },
        workspaceValue: { shared: { workspace: true }, workspaceOnly: 'workspace' },
        workspaceFolderValue: { shared: { folder: true }, folderOnly: 'folder' },
      }),
    })) as never;
    const storage = new VsCodeSettingsStorage();

    expect(storage.effective('providerProfiles', { kind: 'user' })).toEqual({
      shared: { default: true, user: true }, defaultOnly: 'default', userOnly: 'user',
    });
    expect(storage.effective('providerProfiles', { kind: 'workspace' })).toEqual({
      shared: { default: true, user: true, workspace: true }, defaultOnly: 'default', userOnly: 'user', workspaceOnly: 'workspace',
    });
  });

  it('reports no remote name in a local window', () => {
    env.remoteName = undefined;
    const storage = new VsCodeSettingsStorage();

    expect(storage.remoteName()).toBeUndefined();
  });

  it('reports vscode.env.remoteName in a remote window', () => {
    env.remoteName = 'wsl';
    try {
      const storage = new VsCodeSettingsStorage();

      expect(storage.remoteName()).toBe('wsl');
    } finally {
      env.remoteName = undefined;
    }
  });

  it('drops a stale external refresh that resolves after a newer mutation', async () => {
    const panel = fakePanel();
    window.createWebviewPanel = (() => panel) as never;
    let configurationChanged: ((event: { affectsConfiguration(section: string): boolean }) => void) | undefined;
    const external = deferred<SettingsHostMessage>();
    const mutation = deferred<SettingsHostMessage>();
    let loads = 0;
    const service = {
      load: (scope: SettingsScope, requestId: string) => ++loads === 1 ? external.promise : Promise.resolve(snapshot(scope, requestId)),
      handle: () => mutation.promise,
    };
    workspaceApi.onDidChangeConfiguration = (listener) => { configurationChanged = listener as never; return { dispose: () => undefined }; };
    const settings = new SettingsPanel({
      asAbsolutePath: (path: string) => `/extension/${path}`,
      secrets: { onDidChange: () => ({ dispose: () => undefined }) },
    } as never, service as never);
    settings.show();

    configurationChanged?.({ affectsConfiguration: () => true });
    await settle();
    panel.receive({ type: 'saveEnvironment', requestId: 'save', scope: { kind: 'user' }, name: 'TOKEN', kind: 'plain', value: 'new', baseline: 'before' });
    mutation.resolve({ type: 'settingsResult', requestId: 'save', ok: true, baseline: 'after', snapshot: snapshot({ kind: 'user' }, 'after').snapshot });
    await settle();
    external.resolve(snapshot({ kind: 'user' }, 'external-change'));
    await settle();

    expect(panel.posted).toEqual([expect.objectContaining({ type: 'settingsResult', requestId: 'save', baseline: 'after' })]);
    settings.dispose();
  });

  it('defers its own configuration-change refresh until the write settles', async () => {
    const panel = fakePanel();
    window.createWebviewPanel = (() => panel) as never;
    let configurationChanged: ((event: { affectsConfiguration(section: string): boolean }) => void) | undefined;
    const mutation = deferred<SettingsHostMessage>();
    const calls: string[] = [];
    const service = {
      load: (scope: SettingsScope, requestId: string) => { calls.push(`load:${requestId}`); return Promise.resolve(snapshot(scope, requestId)); },
      handle: () => { calls.push('handle'); return mutation.promise; },
    };
    workspaceApi.onDidChangeConfiguration = (listener) => { configurationChanged = listener as never; return { dispose: () => undefined }; };
    const settings = new SettingsPanel({
      asAbsolutePath: (path: string) => `/extension/${path}`,
      secrets: { onDidChange: () => ({ dispose: () => undefined }) },
    } as never, service as never);
    settings.show();

    panel.receive({ type: 'saveEnvironment', requestId: 'save', scope: { kind: 'user' }, name: 'TOKEN', kind: 'plain', value: 'new', baseline: 'before' });
    configurationChanged?.({ affectsConfiguration: () => true });
    await settle();
    expect(calls).toEqual(['handle']);

    mutation.resolve({ type: 'settingsResult', requestId: 'save', ok: true, baseline: 'after', snapshot: snapshot({ kind: 'user' }, 'after').snapshot });
    await settle();

    expect(calls).toEqual(['handle', 'load:external-change']);
    expect(panel.posted.map((message) => message.requestId)).toEqual(['save', 'external-change']);
    settings.dispose();
  });

  it('delivers only the newest scope load when responses resolve in reverse order', async () => {
    const panel = fakePanel();
    window.createWebviewPanel = (() => panel) as never;
    const user = deferred<SettingsHostMessage>();
    const workspace = deferred<SettingsHostMessage>();
    const service = { load: (scope: SettingsScope) => scope.kind === 'user' ? user.promise : workspace.promise, handle: () => Promise.reject(new Error('unused')) };
    workspaceApi.onDidChangeConfiguration = noConfigurationChange;
    const settings = new SettingsPanel({ asAbsolutePath: (path: string) => `/extension/${path}`, secrets: { onDidChange: () => ({ dispose: () => undefined }) } } as never, service as never);
    settings.show();

    panel.receive({ type: 'ready', requestId: 'user-load', scope: { kind: 'user' } });
    panel.receive({ type: 'loadSettings', requestId: 'workspace-load', scope: { kind: 'workspace' } });
    workspace.resolve(snapshot({ kind: 'workspace' }, 'workspace-load'));
    await settle();
    user.resolve(snapshot({ kind: 'user' }, 'user-load'));
    await settle();

    expect(panel.posted).toEqual([expect.objectContaining({ requestId: 'workspace-load' })]);
    settings.dispose();
  });
});

it('fences catalog responses by target and scope without replacing settings state', async () => {
  const panel = fakePanel();
  window.createWebviewPanel = (() => panel) as never;
  workspaceApi.onDidChangeConfiguration = noConfigurationChange;
  const requests = new Map<string, Deferred<SettingsHostMessage>>();
  const service = {
    load: async (scope: SettingsScope, id: string) => snapshot(scope, id),
    loadModels: (message: { requestId: string }) => { const result = deferred<SettingsHostMessage>(); requests.set(message.requestId, result); return result.promise; },
  };
  const settings = new SettingsPanel({ asAbsolutePath: (path: string) => `/extension/${path}`, secrets: { onDidChange: () => ({ dispose: () => undefined }) } } as never, service as never);
  settings.show();
  const scope: SettingsScope = { kind: 'user' };
  const respond = (id: string) => requests.get(id)!.resolve({ type: 'settingsModels', requestId: id, catalog: [], source: 'live' });
  panel.receive({ type: 'loadModels', requestId: 'old', scope, provider: 'codex' });
  panel.receive({ type: 'loadModels', requestId: 'new', scope, provider: 'codex' });
  panel.receive({ type: 'loadModels', requestId: 'profile', scope, profileId: 'codex' });
  respond('new'); respond('profile'); respond('old'); await settle();
  expect(panel.posted.map(message => message.requestId)).toEqual(['new', 'profile']);
  panel.receive({ type: 'loadModels', requestId: 'late', scope, provider: 'claude' });
  panel.receive({ type: 'loadSettings', requestId: 'workspace', scope: { kind: 'workspace' } });
  await settle(); respond('late'); await settle();
  expect(panel.posted.map(message => message.requestId)).toEqual(['new', 'profile', 'workspace']);
  panel.receive({ type: 'loadModels', requestId: 'wrong-scope', scope, provider: 'claude' });
  expect(requests.has('wrong-scope')).toBe(false);
  settings.dispose();
});

it('handles a star toggle outside the mutation queue and forwards shortlist changes', async () => {
  const panel = fakePanel();
  window.createWebviewPanel = (() => panel) as never;
  workspaceApi.onDidChangeConfiguration = noConfigurationChange;
  const toggles: unknown[] = [];
  const reply = { type: 'settingsModelShortlist', provider: 'claude', shortlist: { starred: ['m'], recents: [] } };
  const service = {
    load: async (scope: SettingsScope, id: string) => snapshot(scope, id),
    handle: () => Promise.reject(new Error('toggle must not use the mutation queue')),
    toggleModelStar: async (message: unknown) => { toggles.push(message); return reply; },
  };
  const settings = new SettingsPanel({ asAbsolutePath: (path: string) => `/extension/${path}`, secrets: { onDidChange: () => ({ dispose: () => undefined }) } } as never, service as never);
  settings.show();
  const scope: SettingsScope = { kind: 'user' };
  panel.receive({ type: 'toggleModelStar', requestId: 't', scope, provider: 'claude', modelId: 'm', starred: true });
  await settle();
  expect(toggles).toHaveLength(1);
  expect(panel.posted).toEqual([reply]);
  settings.routeModelShortlistChanged({ profileId: 'p' }, { starred: [], recents: ['r'] });
  expect(panel.posted[1]).toEqual({ type: 'settingsModelShortlist', profileId: 'p', shortlist: { starred: [], recents: ['r'] } });
  settings.dispose();
});

it('answers a rejected star toggle with the current shortlist so the webview reverts', async () => {
  const panel = fakePanel();
  window.createWebviewPanel = (() => panel) as never;
  workspaceApi.onDidChangeConfiguration = noConfigurationChange;
  const current = { type: 'settingsModelShortlist', provider: 'claude', shortlist: { starred: [], recents: [] } };
  const service = {
    load: async (scope: SettingsScope, id: string) => snapshot(scope, id),
    toggleModelStar: async () => { throw new Error('daemon down'); },
    currentShortlist: async () => current,
  };
  const settings = new SettingsPanel({ asAbsolutePath: (path: string) => `/extension/${path}`, secrets: { onDidChange: () => ({ dispose: () => undefined }) } } as never, service as never);
  settings.show();
  panel.receive({ type: 'toggleModelStar', requestId: 't', scope: { kind: 'user' }, provider: 'claude', modelId: 'm', starred: true });
  await settle();
  expect(panel.posted).toEqual([current]);
  settings.dispose();
});
