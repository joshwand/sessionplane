// One WebviewPanel per session. Subscribes through the daemon client, forwards
// snapshot/append/replace to the webview, and services file-open requests.

import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import * as vscode from 'vscode';

import type { ChatItem, Session } from '@vsagent/protocol';

import type { DaemonClient } from './daemon-client.js';

type ViewMessage =
  | { type: 'ready' }
  | { type: 'openFile'; path: string; line?: number }
  | { type: 'openDiff'; path: string; toolUseId: string };

export class ChatPanels {
  private readonly panels = new Map<string, vscode.WebviewPanel>();

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly client: DaemonClient,
    private readonly log: (message: string) => void,
  ) {}

  /** Route a daemon chat event to the owning panel. */
  routeEvent(
    method: 'chat.append' | 'chat.replace',
    params: { sessionId: string; item: ChatItem },
  ): void {
    const panel = this.panels.get(params.sessionId);
    if (panel === undefined) return;
    void panel.webview.postMessage({
      type: method === 'chat.append' ? 'append' : 'replace',
      item: params.item,
    });
  }

  routeSessionUpdate(session: Session): void {
    const panel = this.panels.get(session.sessionId);
    if (panel === undefined) return;
    void panel.webview.postMessage({ type: 'session', session });
  }

  async open(sessionId: string): Promise<void> {
    const existing = this.panels.get(sessionId);
    if (existing !== undefined) {
      existing.reveal(vscode.ViewColumn.Active, false);
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      'vsagent.chat',
      'Agent Chat',
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.file(this.context.asAbsolutePath('dist'))],
      },
    );
    this.panels.set(sessionId, panel);
    panel.onDidDispose(() => {
      this.panels.delete(sessionId);
      void this.client.call('sessions.unsubscribe', { sessionId }).catch(() => undefined);
    });

    panel.webview.onDidReceiveMessage((message: ViewMessage) => {
      switch (message.type) {
        case 'ready':
          void this.subscribe(sessionId, panel);
          break;
        case 'openFile':
          void this.openFile(message.path, message.line);
          break;
        case 'openDiff':
          // Diff-vs-file-history arrives with the file-history provider.
          void this.openFile(message.path);
          break;
      }
    });

    panel.webview.html = this.html(panel.webview);
  }

  private async subscribe(sessionId: string, panel: vscode.WebviewPanel): Promise<void> {
    try {
      const snapshot = await this.client.call('sessions.subscribe', { sessionId });
      panel.title = snapshot.session.title.slice(0, 40) || 'Agent Chat';
      void panel.webview.postMessage({
        type: 'snapshot',
        session: snapshot.session,
        items: snapshot.items,
      });
    } catch (error) {
      this.log(`subscribe failed for ${sessionId}: ${String(error)}`);
      void panel.webview.postMessage({
        type: 'error',
        message: `Could not load session: ${String(error)}`,
      });
    }
  }

  private async openFile(path: string, line?: number): Promise<void> {
    try {
      const doc = await vscode.workspace.openTextDocument(path);
      const editor = await vscode.window.showTextDocument(doc, { preview: true });
      if (line !== undefined) {
        const position = new vscode.Position(Math.max(0, line - 1), 0);
        editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
        editor.selection = new vscode.Selection(position, position);
      }
    } catch (error) {
      void vscode.window.showWarningMessage(`Could not open ${path}: ${String(error)}`);
    }
  }

  private html(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.file(this.context.asAbsolutePath(join('dist', 'webview', 'main.js'))),
    );
    const cssPath = this.context.asAbsolutePath(join('dist', 'webview', 'main.css'));
    const styleLink = existsSync(cssPath)
      ? `<link rel="stylesheet" href="${webview.asWebviewUri(vscode.Uri.file(cssPath))}" />`
      : '';
    const nonce = randomBytes(16).toString('hex');
    // 'unsafe-inline' styles: the bundle injects its stylesheet at runtime.
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy"
        content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src ${webview.cspSource} data:;" />
  ${styleLink}
</head>
<body>
  <div id="root"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }

  disposeAll(): void {
    for (const panel of this.panels.values()) panel.dispose();
    this.panels.clear();
  }
}
