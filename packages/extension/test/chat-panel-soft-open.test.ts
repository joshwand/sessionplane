import { afterEach, describe, expect, it } from 'vitest';

import { ChatPanels } from '../src/chat-panel.js';
import { window, commands } from './vscode-stub.js';

const originalCreateWebviewPanel = window.createWebviewPanel;

afterEach(() => {
  window.createWebviewPanel = originalCreateWebviewPanel;
});

interface FakePanel {
  title: string;
  visible: boolean;
  active: boolean;
  disposed: boolean;
  webview: Record<string, unknown>;
  reveal: () => void;
  dispose: () => void;
  onDidDispose: (listener: () => void) => { dispose: () => void };
  onDidChangeViewState: (listener: () => void) => { dispose: () => void };
}

function fakePanel(): FakePanel {
  const disposeListeners: (() => void)[] = [];
  const panel: FakePanel = {
    title: 'Agent Chat',
    visible: true,
    active: true,
    disposed: false,
    webview: {
      html: '',
      postMessage: () => Promise.resolve(true),
      onDidReceiveMessage: () => ({ dispose: () => undefined }),
      asWebviewUri: (uri: { fsPath: string }) => `vscode-webview://${uri.fsPath}`,
      cspSource: 'vscode-webview://host',
    },
    reveal: () => undefined,
    dispose: () => {
      panel.disposed = true;
      for (const listener of disposeListeners) listener();
    },
    onDidDispose: (listener) => {
      disposeListeners.push(listener);
      return { dispose: () => undefined };
    },
    onDidChangeViewState: () => ({ dispose: () => undefined }),
  };
  return panel;
}

function harness(): { panels: ChatPanels; created: FakePanel[] } {
  const created: FakePanel[] = [];
  window.createWebviewPanel = (() => {
    const panel = fakePanel();
    created.push(panel);
    return panel;
  }) as unknown as typeof window.createWebviewPanel;
  const client = { call: () => Promise.resolve({}) };
  const context = { asAbsolutePath: (path: string) => `/ext/${path}` };
  return {
    panels: new ChatPanels(context as never, client as never, () => undefined),
    created,
  };
}

describe('sidebar soft-open chat panels', () => {
  it('keeps a preview on composer input without taking focus', async () => {
    const { panels, created } = harness();
    await panels.openSoft('draft');
    await (panels as unknown as {
      onViewMessage: (id: string, panel: unknown, message: unknown) => Promise<void>;
    }).onViewMessage('draft', created[0], { type: 'keepOpen' });
    const open = commands.executed.filter((entry) => entry.command === 'vscode.openWith').at(-1)!;
    expect(open.args[2]).toMatchObject({ preview: false, preserveFocus: true });
    await panels.openSoft('next');
    expect(created[0].disposed).toBe(false);
  });
  it('replaces the previous panel opened by an ordinary sidebar session click', async () => {
    const { panels, created } = harness();

    await panels.openSoft('a');
    await panels.openSoft('b');

    expect(created).toHaveLength(2);
    expect(created[0].disposed).toBe(true);
    expect(created[1].disposed).toBe(false);
  });

  it('never replaces a panel opened through a durable route', async () => {
    const { panels, created } = harness();

    await panels.open('durable');
    await panels.openSoft('soft-a');
    await panels.openSoft('soft-b');

    expect(created).toHaveLength(3);
    expect(created[0].disposed).toBe(false);
    expect(created[1].disposed).toBe(true);
    expect(created[2].disposed).toBe(false);
  });

  it('promotes a soft panel when an explicit route opens the same session', async () => {
    const { panels, created } = harness();

    await panels.openSoft('a');
    await panels.open('a');
    await panels.openSoft('b');
    await panels.openSoft('c');

    expect(created).toHaveLength(3);
    expect(created[0].disposed).toBe(false);
    expect(created[1].disposed).toBe(true);
    expect(created[2].disposed).toBe(false);
  });
});
