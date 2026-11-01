import { afterEach, describe, expect, it } from 'vitest';

import { ChatPanels } from '../src/chat-panel.js';
import { window, workspace } from './vscode-stub.js';

const originalCreateWebviewPanel = window.createWebviewPanel;
const originalGetConfiguration = workspace.getConfiguration;
const originalOnChange = workspace.onDidChangeConfiguration;

afterEach(() => {
  window.createWebviewPanel = originalCreateWebviewPanel;
  workspace.getConfiguration = originalGetConfiguration;
  workspace.onDidChangeConfiguration = originalOnChange;
});

type ConfigListener = (event: { affectsConfiguration: (section: string) => boolean }) => void;
type Posted = { type: string; hosts?: string[] };

function setup(initialHosts: unknown) {
  let hosts = initialHosts;
  let messageListener: (message: unknown) => void = () => undefined;
  let configListener: ConfigListener = () => undefined;
  const posted: Posted[] = [];
  const lines: string[] = [];
  // Registered before ChatPanels is built, so its constructor subscription is captured.
  workspace.onDidChangeConfiguration = ((listener: ConfigListener) => {
    configListener = listener;
    return { dispose: () => undefined };
  }) as unknown as typeof workspace.onDidChangeConfiguration;
  workspace.getConfiguration = (() => ({ get: () => hosts, update: () => Promise.resolve() })) as unknown as typeof workspace.getConfiguration;
  const webview = {
    html: '',
    postMessage: (message: Posted) => { posted.push(message); return Promise.resolve(true); },
    onDidReceiveMessage: (listener: (message: unknown) => void) => { messageListener = listener; return { dispose: () => undefined }; },
    asWebviewUri: (uri: { fsPath: string }) => `vscode-webview://${uri.fsPath}`,
    cspSource: 'vscode-webview://host',
  };
  window.createWebviewPanel = (() => ({
    title: 'Agent Chat', visible: true, active: true, webview,
    reveal: () => undefined, dispose: () => undefined,
    onDidDispose: () => ({ dispose: () => undefined }),
    onDidChangeViewState: () => ({ dispose: () => undefined }),
  })) as unknown as typeof window.createWebviewPanel;
  const client = { call: () => Promise.resolve({}) };
  const panels = new ChatPanels({ asAbsolutePath: (p: string) => `/ext/${p}` } as never, client as never, (line) => lines.push(line));
  return {
    panels, webview, posted, lines,
    ready: () => messageListener({ type: 'ready' }),
    setHosts: (next: unknown) => { hosts = next; configListener({ affectsConfiguration: (s) => s === 'vsagent.remoteImageHosts' }); },
  };
}

const hostMessages = (posted: Posted[]): Posted[] => posted.filter((m) => m.type === 'remoteImageHosts');

describe('chat panel remote image hosts', () => {
  it('puts only the valid configured hosts in the panel CSP and logs the invalid ones', async () => {
    const h = setup(['img.example.com', 'https://bad.example', '*.cdn.example.org']);
    await h.panels.open('a');
    const csp = /content="([^"]+)"/.exec(h.webview.html)?.[1] ?? '';
    expect(/img-src ([^;]+)/.exec(csp)?.[1]).toBe('vscode-webview://host data: https://img.example.com https://*.cdn.example.org');
    expect(h.lines.some((line) => line.includes('ignoring invalid vsagent.remoteImageHosts entry: "https://bad.example"'))).toBe(true);
    h.panels.disposeAll();
  });

  it('sends the list on ready and re-sends it when the setting changes', async () => {
    const h = setup(['img.example.com']);
    await h.panels.open('a');
    h.ready();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(hostMessages(h.posted)).toEqual([{ type: 'remoteImageHosts', hosts: ['img.example.com'] }]);
    h.setHosts(['img.example.com', 'nope/x']);
    expect(hostMessages(h.posted).at(-1)).toEqual({ type: 'remoteImageHosts', hosts: ['img.example.com'] });
    h.panels.disposeAll();
  });

  it('posts only hosts the panel CSP already allows: added hosts wait for a reopen, removed hosts stop at once', async () => {
    const h = setup(['a.example.com', 'b.example.com']);
    await h.panels.open('a');
    h.ready();
    await new Promise((resolve) => setTimeout(resolve, 0));
    h.setHosts(['a.example.com', 'c.example.com']);
    expect(hostMessages(h.posted).at(-1)).toEqual({ type: 'remoteImageHosts', hosts: ['a.example.com'] });
    h.setHosts([]);
    expect(hostMessages(h.posted).at(-1)).toEqual({ type: 'remoteImageHosts', hosts: [] });
    h.panels.disposeAll();
  });
});
