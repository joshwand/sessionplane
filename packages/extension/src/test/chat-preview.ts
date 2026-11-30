import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { WebSocket } from 'ws';
import { ChatPanels } from '../chat-panel.js';

export function activate(): void {}

async function tabFontStyles(): Promise<string[]> {
  const targets = await (await fetch(`http://127.0.0.1:${process.env.SESSIONPLANE_PREVIEW_DEBUG_PORT}/json`)).json() as
    { type: string; url: string; webSocketDebuggerUrl: string }[];
  const target = targets.find((entry) => entry.type === 'page' && entry.url.includes('workbench'));
  assert.ok(target, 'workbench renderer not found');
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise<void>((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  try {
    return await new Promise<string[]>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('tab style inspection timed out')), 5000);
      socket.on('message', (data) => {
        const reply = JSON.parse(String(data));
        if (reply.id !== 1) return;
        clearTimeout(timeout);
        if (reply.error || reply.result.exceptionDetails) reject(new Error(JSON.stringify(reply)));
        else resolve(reply.result.result.value);
      });
      socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { returnByValue: true,
        expression: `Array.from(document.querySelectorAll('.tabs-container .tab .label-name'))
          .filter(el => el.textContent === 'Agent Chat').map(el => getComputedStyle(el).fontStyle)` } }));
    });
  } finally { socket.close(); }
}

export async function run(): Promise<void> {
  const panels = new ChatPanels(
    { asAbsolutePath: (path: string) => path } as vscode.ExtensionContext,
    { call: async () => ({}) } as never,
    console.log,
  );
  // Exercise the real editor shell without starting a daemon or a chat turn.
  (panels as unknown as { html: () => string }).html = () => '<html><body>Preview test</body></html>';
  const tabs = () => vscode.window.tabGroups.all.flatMap((group) => group.tabs)
    .filter((tab) => tab.input instanceof vscode.TabInputCustom && tab.input.viewType === 'sessionplane.chat');
  const settle = async (check: () => boolean) => {
    const deadline = Date.now() + 5000;
    while (!check() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 25));
    assert.ok(check(), 'editor tabs did not reach expected state');
  };
  try {
    await panels.openSoft('preview-a');
    await settle(() => tabs().length === 1 && tabs()[0]!.isPreview);
    assert.equal(tabs()[0]!.label, 'Agent Chat');
    assert.deepEqual(await tabFontStyles(), ['italic']);
    await panels.openSoft('preview-b');
    await settle(() => tabs().length === 1 && tabs()[0]!.isPreview);
    await panels.open('preview-b');
    await settle(() => tabs().length === 1 && !tabs()[0]!.isPreview);
    assert.deepEqual(await tabFontStyles(), ['normal']);
    await panels.openSoft('preview-c');
    await settle(() => tabs().length === 2 && tabs().filter((tab) => tab.isPreview).length === 1);
    await panels.openSoft('preview-b');
    assert.equal(tabs().filter((tab) => !tab.isPreview).length, 1);
    await Promise.all([panels.openSoft('rapid'), panels.openSoft('rapid'), panels.open('rapid')]);
    await panels.openSoft('after-rapid');
    await settle(() => tabs().length === 3 && tabs().filter((tab) => tab.isPreview).length === 1);
    const manager = panels as unknown as {
      panels: Map<string, vscode.WebviewPanel>;
      onViewMessage: (id: string, panel: vscode.WebviewPanel, message: { type: 'keepOpen' }) => Promise<void>;
    };
    await manager.onViewMessage('after-rapid', manager.panels.get('after-rapid')!, { type: 'keepOpen' });
    await settle(() => tabs().every((tab) => !tab.isPreview));
    assert.ok((await tabFontStyles()).every((style) => style === 'normal'));
    await panels.openSoft('after-typing');
    await settle(() => tabs().length === 4);
    console.log('PASS: composer edit promotes the tab and preserves it on subsequent browsing');
    console.log('PASS: italic preview, normal promoted title, replacement, durable re-selection, and rapid double-click');
  } finally {
    panels.disposeAll();
  }
}
