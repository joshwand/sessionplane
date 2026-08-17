// Host side of the sessions sidebar: a WebviewViewProvider holding the state
// the view renders (sessions, pins, scope, workspace roots, connection status)
// and pushing it across the bridge. The view itself lives in the webview
// package's sidebar bundle; the shaping rules both sides use come from
// @vsagent/protocol.

import * as vscode from 'vscode';

import {
  DEFAULT_SCOPE,
  SCOPE_LABELS,
  type Session,
  type SessionScope,
  type SidebarHostMessage,
  type SidebarViewMessage,
} from '@vsagent/protocol';

import { createVisibilityCatchUp } from './tree-model.js';
import { webviewHtml } from './webview-html.js';

export const SIDEBAR_VIEW_ID = 'vsagent.sessions';

/** Status text the view shows before the daemon has answered. */
export const CONNECTING_STATUS = 'Connecting to daemon…';

export class SidebarViewProvider implements vscode.WebviewViewProvider {
  private view: vscode.WebviewView | undefined;
  /**
   * Listeners per resolved view. A view's own dispose can arrive after the next
   * one has resolved, so the subscriptions are keyed by the view they belong to
   * rather than pooled — a late dispose that tore down a shared pool would take
   * the live view's message and visibility listeners with it.
   */
  private readonly viewSubscriptions = new Map<vscode.WebviewView, vscode.Disposable[]>();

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
    this.viewSubscriptions.set(view, [
      view.webview.onDidReceiveMessage((message: SidebarViewMessage) => {
        if (message.type === 'ready') {
          // A view resolved after the daemon answered has missed every push,
          // so the handshake is answered with the whole state.
          this.postAll();
        } else if (message.type === 'openSession') {
          this.onOpenSession(message.sessionId);
        }
      }),
      // A hidden webview's timers are throttled or suspended, so the view's own
      // clock can be arbitrarily far behind by the time it comes back. It
      // re-reads the clock on any host message, so this one re-push on re-show
      // is what brings its rows back in step — and it also delivers whatever
      // the view missed while it was away.
      createVisibilityCatchUp(view, () => {
        this.refreshView();
      }),
      view.onDidDispose(() => {
        this.disposeView(view);
      }),
    ]);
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
   * Re-push what is already held, with no daemon round-trip. The view re-reads
   * its clock whenever a message lands, so a push of unchanged data is how the
   * host makes the relative times in the rows catch up.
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

  /** Tears down one view's listeners, leaving any newer view untouched. */
  private disposeView(view: vscode.WebviewView): void {
    if (this.view === view) this.view = undefined;
    for (const subscription of this.viewSubscriptions.get(view) ?? []) subscription.dispose();
    this.viewSubscriptions.delete(view);
  }

  dispose(): void {
    for (const view of [...this.viewSubscriptions.keys()]) this.disposeView(view);
  }
}

/** Absolute paths of the open workspace folders. */
export function workspaceRoots(): string[] {
  return (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath);
}
