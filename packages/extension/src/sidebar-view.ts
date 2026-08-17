// Host side of the sessions sidebar: a WebviewViewProvider holding the state
// the view renders (sessions, pins, scope, workspace roots, connection status)
// and pushing it across the bridge. The view itself lives in the webview
// package's sidebar bundle; the shaping rules both sides use come from
// @vsagent/protocol.

import * as vscode from 'vscode';

import { DEFAULT_SCOPE, SCOPE_LABELS, type Session, type SessionScope } from '@vsagent/protocol';

import { createVisibilityCatchUp } from './tree-model.js';
import { webviewHtml } from './webview-html.js';

/** Host -> sidebar view. Mirrors the union the sidebar bundle parses. */
type SidebarHostMessage =
  | { type: 'sessions'; sessions: Session[] }
  | { type: 'sessionUpsert'; session: Session }
  | { type: 'pinned'; sessionIds: string[] }
  | { type: 'scope'; scope: SessionScope }
  | { type: 'workspaceRoots'; roots: string[] }
  | { type: 'status'; text: string };

/** Sidebar view -> host. */
type SidebarViewMessage = { type: 'ready' } | { type: 'openSession'; sessionId: string };

export const SIDEBAR_VIEW_ID = 'vsagent.sessions';

/** Status text the view shows before the daemon has answered. */
export const CONNECTING_STATUS = 'Connecting to daemon…';

export class SidebarViewProvider implements vscode.WebviewViewProvider {
  private view: vscode.WebviewView | undefined;
  private readonly resolvedSubscriptions: vscode.Disposable[] = [];

  private sessions: Session[] = [];
  private status: string | undefined = CONNECTING_STATUS;
  private pinnedSessionIds: string[] = [];
  private scope: SessionScope = DEFAULT_SCOPE;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly onOpenSession: (sessionId: string) => void,
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.file(this.context.asAbsolutePath('dist'))],
    };
    this.resolvedSubscriptions.push(
      view.webview.onDidReceiveMessage((message: SidebarViewMessage) => {
        if (message.type === 'ready') {
          // A view resolved after the daemon answered has missed every push,
          // so the handshake is answered with the whole state.
          this.postAll();
        } else if (message.type === 'openSession') {
          this.onOpenSession(message.sessionId);
        }
      }),
      // The rows carry elapsed times the view computes from what it holds, so
      // a view that comes back after being hidden earns one re-push.
      createVisibilityCatchUp(view, () => {
        this.refreshView();
      }),
      view.onDidDispose(() => {
        if (this.view === view) this.view = undefined;
        this.disposeResolved();
      }),
    );
    this.showScope();
    view.webview.html = webviewHtml(view.webview, this.context, 'sidebar');
  }

  /** True while the view is on screen; false when it is hidden or unresolved. */
  get visible(): boolean {
    return this.view?.visible ?? false;
  }

  setSessions(sessions: Session[]): void {
    this.sessions = sessions;
    this.status = undefined;
    this.post({ type: 'sessions', sessions });
  }

  /** Update one session in place (from session.updated events). */
  upsert(session: Session): void {
    const index = this.sessions.findIndex((s) => s.sessionId === session.sessionId);
    if (index === -1) this.sessions.push(session);
    else this.sessions[index] = session;
    this.post({ type: 'sessionUpsert', session });
  }

  setMessage(text: string): void {
    this.status = text;
    this.post({ type: 'status', text });
  }

  /**
   * Re-push what is already held, with no daemon round-trip, so the relative
   * times in the rows advance while nothing else happens.
   */
  refreshView(): void {
    if (this.status !== undefined || this.sessions.length === 0) return;
    this.post({ type: 'sessions', sessions: this.sessions });
  }

  setPinnedSessionIds(ids: readonly string[]): void {
    this.pinnedSessionIds = [...ids];
    this.post({ type: 'pinned', sessionIds: this.pinnedSessionIds });
  }

  isPinned(sessionId: string): boolean {
    return this.pinnedSessionIds.includes(sessionId);
  }

  setScope(scope: SessionScope): void {
    this.scope = scope;
    this.post({ type: 'scope', scope });
    this.showScope();
  }

  getScope(): SessionScope {
    return this.scope;
  }

  /**
   * The active scope rides in the view title, so a filtered list never reads
   * as an empty one. The in-view scope chips replace this in stage 3.
   */
  private showScope(): void {
    if (this.view !== undefined) this.view.description = SCOPE_LABELS[this.scope];
  }

  private postAll(): void {
    this.post({ type: 'workspaceRoots', roots: workspaceRoots() });
    this.post({ type: 'pinned', sessionIds: this.pinnedSessionIds });
    this.post({ type: 'scope', scope: this.scope });
    if (this.status !== undefined) this.post({ type: 'status', text: this.status });
    else this.post({ type: 'sessions', sessions: this.sessions });
  }

  private post(message: SidebarHostMessage): void {
    void this.view?.webview.postMessage(message);
  }

  private disposeResolved(): void {
    for (const subscription of this.resolvedSubscriptions.splice(0)) subscription.dispose();
  }

  dispose(): void {
    this.disposeResolved();
  }
}

/** Absolute paths of the open workspace folders. */
export function workspaceRoots(): string[] {
  return (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath);
}
