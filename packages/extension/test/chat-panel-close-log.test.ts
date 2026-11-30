import { afterEach, describe, expect, it } from 'vitest';

import { ChatPanels } from '../src/chat-panel.js';
import { TabInputCustom, Uri, tabEvents, window } from './vscode-stub.js';

const originalCreateWebviewPanel = window.createWebviewPanel;

afterEach(() => {
  window.createWebviewPanel = originalCreateWebviewPanel;
});

function fakePanel(): Record<string, unknown> {
  const disposeListeners: (() => void)[] = [];
  return {
    title: 'Agent Chat',
    visible: true,
    active: true,
    webview: {
      html: '',
      postMessage: () => Promise.resolve(true),
      onDidReceiveMessage: () => ({ dispose: () => undefined }),
      asWebviewUri: (uri: { fsPath: string }) => `vscode-webview://${uri.fsPath}`,
      cspSource: 'vscode-webview://host',
    },
    reveal: () => undefined,
    dispose: () => { for (const listener of disposeListeners) listener(); },
    onDidDispose: (listener: () => void) => {
      disposeListeners.push(listener);
      return { dispose: () => undefined };
    },
    onDidChangeViewState: () => ({ dispose: () => undefined }),
  };
}

function harness(): { panels: ChatPanels; created: { dispose: () => void }[]; lines: string[] } {
  const created: { dispose: () => void }[] = [];
  const lines: string[] = [];
  window.createWebviewPanel = (() => {
    const panel = fakePanel();
    created.push(panel as never);
    return panel;
  }) as unknown as typeof window.createWebviewPanel;
  const client = { call: () => Promise.resolve({}) };
  const context = { asAbsolutePath: (path: string) => `/ext/${path}` };
  return {
    panels: new ChatPanels(context as never, client as never, (line) => lines.push(line)),
    created,
    lines,
  };
}

describe('chat panel open and close logging', () => {
  it('logs soft and durable opens with the preview flag', async () => {
    const { panels, lines } = harness();
    await panels.openSoft('a');
    await panels.open('b');
    expect(lines).toContain('chat open session=a preview=true existing=false');
    expect(lines).toContain('chat open session=b preview=false existing=false');
    panels.disposeAll();
  });

  it('logs an ordinary close as closed with a timestamp', async () => {
    const { panels, created, lines } = harness();
    await panels.open('a');
    created[0].dispose();
    expect(lines.some((line) => /^chat close session=a at=\d{4}-\d\d-\d\dT[\d:.]+Z reason=closed$/.test(line))).toBe(true);
    panels.disposeAll();
  });

  it('logs closes caused by disposeAll as shutdown', async () => {
    const { panels, lines } = harness();
    await panels.open('a');
    panels.disposeAll();
    expect(lines.some((line) => /^chat close session=a at=\S+ reason=shutdown$/.test(line))).toBe(true);
    expect(lines.some((line) => line.includes('reason=closed'))).toBe(false);
  });

  it('logs preview and pinned state of closed chat tabs only', () => {
    const { panels, lines } = harness();
    const chatUri = Uri.from({ scheme: 'sessionplane-session', path: '/s1/Some title' });
    tabEvents.fire({ closed: [
      { input: new TabInputCustom(chatUri, 'sessionplane.chat'), isPreview: true, isPinned: false },
      { input: new TabInputCustom(chatUri, 'other.editor'), isPreview: true, isPinned: false },
      { input: {}, isPreview: false, isPinned: false },
    ] });
    const tabLines = lines.filter((line) => line.startsWith('chat tab closed'));
    expect(tabLines).toHaveLength(1);
    expect(tabLines[0]).toMatch(/session=s1 at=\S+ reason=closed isPreview=true isPinned=false$/);
    panels.disposeAll();
    tabEvents.fire({ closed: [{ input: new TabInputCustom(chatUri, 'sessionplane.chat'), isPreview: false, isPinned: true }] });
    expect(lines.filter((line) => line.startsWith('chat tab closed'))).toHaveLength(1);
  });
});
