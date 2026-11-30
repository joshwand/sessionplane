import { afterEach, describe, expect, it, vi } from 'vitest';

import { ChatPanels } from '../src/chat-panel.js';
import { window, workspace } from './vscode-stub.js';

const originalCreateWebviewPanel = window.createWebviewPanel;
const originalGetConfiguration = workspace.getConfiguration;
const originalOnChange = workspace.onDidChangeConfiguration;

afterEach(() => {
  vi.unstubAllGlobals();
  window.createWebviewPanel = originalCreateWebviewPanel;
  workspace.getConfiguration = originalGetConfiguration;
  workspace.onDidChangeConfiguration = originalOnChange;
});

type ConfigListener = (event: { affectsConfiguration: (section: string) => boolean }) => void;
type Posted = { type: string; hosts?: string[]; requestId?: string; ok?: boolean; dataUri?: string; reason?: string };

function setup(initialHosts: unknown) {
  let hosts = initialHosts;
  let messageListener: (message: unknown) => void = () => undefined;
  let configListener: ConfigListener = () => undefined;
  let disposeListener: () => void = () => undefined;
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
    onDidDispose: (listener: () => void) => { disposeListener = listener; return { dispose: () => undefined }; },
    onDidChangeViewState: () => ({ dispose: () => undefined }),
  })) as unknown as typeof window.createWebviewPanel;
  const client = { call: () => Promise.resolve({}) };
  const panels = new ChatPanels({ asAbsolutePath: (p: string) => `/ext/${p}` } as never, client as never, (line) => lines.push(line));
  return {
    panels, webview, posted, lines,
    ready: () => messageListener({ type: 'ready' }),
    send: (message: unknown) => messageListener(message),
    close: () => disposeListener(),
    setHosts: (next: unknown) => { hosts = next; configListener({ affectsConfiguration: (s) => s === 'sessionplane.remoteImageHosts' }); },
  };
}

const hostMessages = (posted: Posted[]): Posted[] => posted.filter((m) => m.type === 'remoteImageHosts');

describe('chat panel remote image hosts', () => {
  it('keeps remote hosts out of the panel CSP and logs invalid entries when posting', async () => {
    const h = setup(['img.example.com', 'https://bad.example', '*.cdn.example.org']);
    await h.panels.open('a');
    const csp = /content="([^"]+)"/.exec(h.webview.html)?.[1] ?? '';
    expect(/img-src ([^;]+)/.exec(csp)?.[1]).toBe('vscode-webview://host data:');
    h.ready();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.lines.some((line) => line.includes('ignoring invalid sessionplane.remoteImageHosts entry: "https://bad.example"'))).toBe(true);
    h.panels.disposeAll();
  });

  it('sends the list on ready and re-sends the full current list on every change', async () => {
    const h = setup(['img.example.com']);
    await h.panels.open('a');
    h.ready();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(hostMessages(h.posted)).toEqual([{ type: 'remoteImageHosts', hosts: ['img.example.com'] }]);
    h.setHosts(['img.example.com', 'nope/x', 'new.example.com']);
    expect(hostMessages(h.posted).at(-1)).toEqual({ type: 'remoteImageHosts', hosts: ['img.example.com', 'new.example.com'] });
    h.setHosts([]);
    expect(hostMessages(h.posted).at(-1)).toEqual({ type: 'remoteImageHosts', hosts: [] });
    h.panels.disposeAll();
  });

  describe('fetchImage', () => {
    const PNG = Uint8Array.from([137, 80, 78, 71]);
    const imageResults = (posted: Posted[]): Posted[] => posted.filter((m) => m.type === 'imageResult');
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

    it('re-reads the setting per request, echoes requestId and refuses hosts no longer listed', async () => {
      const fetchMock = vi.fn(() => Promise.resolve(new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } })));
      vi.stubGlobal('fetch', fetchMock);
      const h = setup(['img.example.com']);
      await h.panels.open('a');
      h.send({ type: 'fetchImage', requestId: 'r1', url: 'https://img.example.com/a.png' });
      await tick();
      expect(imageResults(h.posted)).toEqual([{ type: 'imageResult', requestId: 'r1', ok: true, dataUri: `data:image/png;base64,${Buffer.from(PNG).toString('base64')}` }]);
      h.setHosts(['other.example.com']);
      h.send({ type: 'fetchImage', requestId: 'r2', url: 'https://img.example.com/a.png' });
      await tick();
      const second = imageResults(h.posted)[1];
      expect(second).toMatchObject({ requestId: 'r2', ok: false });
      expect(second?.reason).toContain('img.example.com is not in sessionplane.remoteImageHosts');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      h.panels.disposeAll();
    });

    it('posts nothing after the panel closes', async () => {
      let release: (response: Response) => void = () => undefined;
      vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { release = resolve; })));
      const h = setup(['img.example.com']);
      await h.panels.open('a');
      h.send({ type: 'fetchImage', requestId: 'r1', url: 'https://img.example.com/a.png' });
      await tick();
      h.close();
      release(new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } }));
      await tick();
      expect(imageResults(h.posted)).toEqual([]);
    });
  });
});
