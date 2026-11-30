// Host side of the sessions sidebar: a WebviewViewProvider holding the state
// the view renders (sessions, pins, scope, workspace roots, connection status)
// and pushing it across the bridge. The view itself lives in the webview
// package's sidebar bundle; the shaping rules both sides use come from
// @sessionplane/session-view.

import * as vscode from 'vscode';

import { type SearchHit, type Session } from '@sessionplane/protocol';
import {
  DEFAULT_SCOPE,
  SESSION_SCOPES,
  type SessionScope,
  type SidebarHostMessage,
  type SidebarSearchFields,
  type SidebarSearchScope,
  type SidebarSearchStats,
  type SidebarViewMessage,
} from '@sessionplane/session-view';

import { webviewHtml } from './webview-html.js';

export const SIDEBAR_VIEW_ID = 'sessionplane.sessions';

/**
 * The command VS Code contributes for every contributed view, which resolves
 * the view if it has not been opened yet and reveals it. Asking for the search
 * field of a view that is closed has to go through this first: a webview that
 * was never resolved has nothing to post to.
 */
export const SIDEBAR_FOCUS_COMMAND = `${SIDEBAR_VIEW_ID}.focus`;

/** Status text the view shows before the daemon has answered. */
export const CONNECTING_STATUS = 'Connecting to daemon…';

/**
 * What a row command says when the session its row named is no longer one the
 * sidebar holds — removed by the daemon, or dropped when the connection did.
 */
export const SESSION_GONE_MESSAGE = 'SessionPlane: that session is no longer in the list';

/**
 * workspaceState key holding the scope chip the user last chose. Scope is a
 * property of the window's work, not of the machine, so it rides in the
 * workspace state rather than globalState.
 */
export const SCOPE_STATE_KEY = 'sessionplane.sessionScope';

/** Tooltip on the activity-bar badge, which carries the needs-you count. */
function badgeTooltip(count: number): string {
  return count === 1 ? '1 session needs you' : `${count} sessions need you`;
}

/**
 * The slice of a vscode view the visibility catch-up needs. The event payload
 * is generic because a WebviewView's event carries nothing and the view itself
 * holds the answer, while other view kinds put the new visibility in the event.
 */
export interface VisibilitySource<E> {
  readonly visible?: boolean;
  onDidChangeVisibility(listener: (e: E) => void): { dispose: () => void };
}

/**
 * One catch-up render when a view becomes visible again. A hidden webview's
 * timers are throttled or suspended, so a view parked for an hour would
 * otherwise come back showing the times it had when it was parked. Typed
 * against the shape rather than the vscode module, so it can be tested.
 */
export function createVisibilityCatchUp<E>(
  view: VisibilitySource<E>,
  onVisible: () => void,
): { dispose: () => void } {
  return view.onDidChangeVisibility((e) => {
    const visible = (e as { visible?: boolean } | undefined)?.visible ?? view.visible;
    if (visible === true) onVisible();
  });
}

/** What the view asks the host to do on its behalf. */
export interface SidebarHandlers {
  /**
   * Open a session's chat, optionally jumping to one transcript record inside
   * it — a search hit's own uuid/cursor (B43 increment 4). `soft` marks an
   * ordinary session-row activation whose panel may be replaced by the next.
   */
  openSession: (
    sessionId: string,
    jump?: { uuid: string; cursor: string },
    soft?: boolean,
  ) => void;
  /** Pin or unpin, which the host records in globalState and pushes back. */
  setPinned: (sessionId: string, pinned: boolean) => void;
  /**
   * Archive or unarchive, which the host records in globalState and pushes
   * back — mirrors setPinned.
   */
  setArchived: (sessionId: string, archived: boolean) => void;
  /**
   * Archive every session in one project group at once, from the group row's
   * own control or its native context menu. The host confirms before doing
   * anything — the view only asks, it never applies the change itself.
   */
  archiveGroup: (projectName: string, sessionIds: string[]) => void;
  /**
   * Mark sessions read or unread, which the host forwards to the daemon's
   * `sessions.markRead`; the daemon's session updates redraw the rows.
   */
  setRead: (sessionIds: string[], read: boolean) => void;
  /**
   * Stop one delegated task, from the stop control on its nested row. The
   * daemon's `sessions.stopTask` is what answers it; the view is told nothing
   * on success, because the session update carrying the task's stopped state
   * is what redraws the row.
   */
  stopTask: (sessionId: string, taskId: string) => void;
  /**
   * Show one subagent's sidecar transcript, from a task row with no live
   * handle on the run it names. The sidecar belongs to the session that
   * spawned it, so this opens that session's chat panel and shows the
   * transcript inside it rather than opening a session of its own.
   */
  openSubagent: (sessionId: string, ref: SubagentRef) => void;
  /**
   * Run one transcript search through `sessions.search`. The view cannot speak
   * JSON-RPC itself, so it hands the host the params it already resolved (the
   * scope chip turned into session ids or a timestamp) and the host makes the
   * call. Rejects on any failure — a refused param, a dropped connection, an
   * RPC error — which is what tells `searchTranscripts` below to post
   * `searchFailed` rather than a result with nothing in it.
   */
  searchTranscripts: (params: {
    query: string;
    scope?: SidebarSearchScope;
    fields?: SidebarSearchFields;
    maxHits: number;
    maxHitsPerSession: number;
  }) => Promise<{ hits: SearchHit[]; stats: SidebarSearchStats; warnings?: string[] }>;
}

/** How a task row addresses the sidecar behind it. Either id resolves it. */
export interface SubagentRef {
  /** The row's own title, so the panel can name the run before it loads. */
  label: string;
  agentId?: string;
  toolUseId?: string;
}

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
  /** The last value given to the hasUnread context key; an unset key reads as false. */
  private publishedHasUnread = false;
  private status: string | undefined = CONNECTING_STATUS;
  private pinnedSessionIds: string[] = [];
  private archivedSessionIds: string[] = [];
  private unarchivedSessionIds: string[] = [];
  private scope: SessionScope;
  /** Folders open in the window, re-read whenever the workspace changes. */
  private roots: string[] = workspaceRoots();
  /**
   * A search request that arrived with no view to post it to. The reveal that
   * follows resolves the view, and its handshake is where the request is
   * finally delivered.
   */
  private searchOnHandshake = false;
  private readonly hostSubscriptions: vscode.Disposable[] = [];

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly handlers: SidebarHandlers,
  ) {
    this.scope = readStoredScope(context);
    // Nothing in this extension watched the workspace before. The workspace
    // scope is answered against these roots, so a folder added or removed
    // while the view is open has to reach it, or the filter keeps answering
    // against the folders the window opened with.
    this.hostSubscriptions.push(
      vscode.workspace.onDidChangeWorkspaceFolders(() => {
        this.roots = workspaceRoots();
        this.post({ type: 'workspaceRoots', roots: this.roots });
      }),
    );
  }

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
          this.handlers.openSession(message.sessionId, message.jump, message.soft);
        } else if (message.type === 'setScope') {
          void this.setScope(message.scope);
        } else if (message.type === 'setPinned') {
          this.handlers.setPinned(message.sessionId, message.pinned);
        } else if (message.type === 'setArchived') {
          this.handlers.setArchived(message.sessionId, message.archived);
        } else if (message.type === 'setRead') {
          this.handlers.setRead(message.sessionIds, message.read);
        } else if (message.type === 'archiveGroup') {
          this.handlers.archiveGroup(message.projectName, message.sessionIds);
        } else if (message.type === 'stopTask') {
          this.handlers.stopTask(message.sessionId, message.taskId);
        } else if (message.type === 'openSubagent') {
          const ref: SubagentRef = { label: message.label };
          if (message.agentId !== undefined) ref.agentId = message.agentId;
          if (message.toolUseId !== undefined) ref.toolUseId = message.toolUseId;
          this.handlers.openSubagent(message.sessionId, ref);
        } else if (message.type === 'searchTranscripts') {
          void this.runSearch(message);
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
    this.showBadge();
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
    this.showBadge();
  }

  /** Update one session in place (from session.updated events). */
  upsert(session: Session): void {
    const index = this.sessions.findIndex((s) => s.sessionId === session.sessionId);
    if (index === -1) this.sessions.push(session);
    else this.sessions[index] = session;
    this.post({ type: 'sessionUpsert', session });
    this.showBadge();
  }

  /**
   * Drop a session the daemon says is gone (session.removed). Returns true
   * when the sidebar was holding it, so the caller can clean up whatever else
   * referenced it.
   */
  remove(sessionId: string): boolean {
    const index = this.sessions.findIndex((s) => s.sessionId === sessionId);
    if (index !== -1) this.sessions.splice(index, 1);
    this.post({ type: 'sessionRemoved', sessionId });
    this.showBadge();
    return index !== -1;
  }

  /**
   * The session a row command names, from the list the view is rendering. The
   * commands used to be handed a tree node carrying the whole record; a
   * webview row can only carry its id across the bridge, so the record is
   * looked up here.
   */
  getSession(sessionId: string): Session | undefined {
    return this.sessions.find((s) => s.sessionId === sessionId);
  }

  /** Ids of the sessions the daemon currently reports as unread. */
  unreadSessionIds(): string[] {
    return this.sessions.filter((s) => s.unread === true).map((s) => s.sessionId);
  }

  /**
   * Reveal the view's search field, from the title-bar search button or the
   * command palette. The command is palette-visible, so it is reachable with
   * the sidebar closed: a message posted then would go to a view that does not
   * exist, so the view is revealed first and the request rides the handshake
   * the freshly resolved view opens with.
   */
  async focusSearch(): Promise<void> {
    if (this.view === undefined) {
      this.searchOnHandshake = true;
      try {
        await vscode.commands.executeCommand(SIDEBAR_FOCUS_COMMAND);
      } catch (error) {
        this.searchOnHandshake = false;
        throw error;
      }
      return;
    }
    // Already resolved but possibly hidden behind another view or a collapsed
    // activity bar. show() takes focus, which is where the typing goes.
    this.view.show(false);
    this.post({ type: 'focusSearch' });
  }

  /**
   * Put a status in place of the list. The status stands in for the whole list
   * in the view, and the states it reports — reconnecting, no daemon bundle —
   * are exactly the ones where what the host is holding stopped describing
   * anything, so the sessions go with it. The badge is recounted from the
   * emptied list rather than left asserting a number nothing backs.
   */
  setMessage(text: string): void {
    this.status = text;
    this.sessions = [];
    this.post({ type: 'status', text });
    this.showBadge();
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

  /**
   * Tell the view a stop it asked for was refused. Nothing is said on the
   * success path — the session update carrying the task's stopped state is what
   * redraws the row — so this is the only thing the view ever hears back about
   * a stop, and without it a refusal reached it as silence.
   */
  taskStopFailed(sessionId: string, taskId: string, message: string): void {
    this.post({ type: 'taskStopFailed', sessionId, taskId, message });
  }

  setPinnedSessionIds(ids: readonly string[]): void {
    this.pinnedSessionIds = [...ids];
    this.post({ type: 'pinned', sessionIds: this.pinnedSessionIds });
  }

  isPinned(sessionId: string): boolean {
    return this.pinnedSessionIds.includes(sessionId);
  }

  setArchivedSessionIds(archivedIds: readonly string[], unarchivedIds: readonly string[]): void {
    this.archivedSessionIds = [...archivedIds];
    this.unarchivedSessionIds = [...unarchivedIds];
    this.post({
      type: 'archived',
      archivedSessionIds: this.archivedSessionIds,
      unarchivedSessionIds: this.unarchivedSessionIds,
    });
  }

  isArchived(sessionId: string): boolean {
    return this.archivedSessionIds.includes(sessionId);
  }

  /**
   * Change the scope and remember it. The chips in the view are the label now
   * — the view.description the native tree used is gone — and the choice
   * survives a window reload because it rides in workspaceState.
   */
  async setScope(scope: SessionScope): Promise<void> {
    this.scope = scope;
    this.post({ type: 'scope', scope });
    await this.context.workspaceState.update(SCOPE_STATE_KEY, scope);
  }

  getScope(): SessionScope {
    return this.scope;
  }

  /**
   * Run one `sessions.search` and post the answer back on the requestId the
   * view sent. The view is the one that drops a stale answer — it compares the
   * requestId against whatever search it is still waiting on — so this always
   * posts what it got rather than trying to guess whether the view still
   * wants it; a search superseded on the view's side is simply discarded
   * there.
   */
  private async runSearch(message: {
    requestId: string;
    query: string;
    scope?: SidebarSearchScope;
    fields?: SidebarSearchFields;
    maxHits: number;
    maxHitsPerSession: number;
  }): Promise<void> {
    const { requestId, query } = message;
    try {
      const params: {
        query: string;
        scope?: SidebarSearchScope;
        fields?: SidebarSearchFields;
        maxHits: number;
        maxHitsPerSession: number;
      } = { query, maxHits: message.maxHits, maxHitsPerSession: message.maxHitsPerSession };
      if (message.scope !== undefined) params.scope = message.scope;
      if (message.fields !== undefined) params.fields = message.fields;
      const { hits, stats, warnings } = await this.handlers.searchTranscripts(params);
      this.post({ type: 'searchResults', requestId, query, hits, stats, ...(warnings ? { warnings } : {}) });
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      this.post({ type: 'searchFailed', requestId, query, message: text });
    }
  }

  /**
   * The needs-you count on the activity-bar icon, so work waiting on the user
   * is visible with the sidebar closed. Counted across every session the
   * daemon reported rather than the scoped subset: a filter is about what the
   * list shows, and attention hidden by a filter is exactly what a badge is
   * for. Zero clears the badge rather than drawing a "0".
   */
  private showBadge(): void {
    const hasUnread = this.sessions.some((s) => s.unread === true);
    if (hasUnread !== this.publishedHasUnread) {
      this.publishedHasUnread = hasUnread;
      void vscode.commands.executeCommand('setContext', HAS_UNREAD_CONTEXT_KEY, hasUnread);
    }
    if (this.view === undefined) return;
    const count = this.sessions.filter((s) => s.status === 'needs-input').length;
    this.view.badge = count === 0 ? undefined : { value: count, tooltip: badgeTooltip(count) };
  }

  private postAll(): void {
    this.post({ type: 'workspaceRoots', roots: this.roots });
    this.post({ type: 'pinned', sessionIds: this.pinnedSessionIds });
    this.post({
      type: 'archived',
      archivedSessionIds: this.archivedSessionIds,
      unarchivedSessionIds: this.unarchivedSessionIds,
    });
    this.post({ type: 'scope', scope: this.scope });
    if (this.status !== undefined) this.post({ type: 'status', text: this.status });
    else this.post({ type: 'sessions', sessions: this.sessions });
    if (this.searchOnHandshake) {
      this.searchOnHandshake = false;
      this.post({ type: 'focusSearch' });
    }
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
    for (const subscription of this.hostSubscriptions.splice(0)) subscription.dispose();
  }
}

/** Context key that is true while any session is unread; gates the overflow Mark All Read. */
export const HAS_UNREAD_CONTEXT_KEY = 'sessionplane.hasUnread';

/**
 * The unread session ids a project group's Mark All Read command was invoked
 * with, from the group row's `data-vscode-context` object.
 */
export function unreadIdsTarget(argument: unknown): string[] {
  if (typeof argument !== 'object' || argument === null) return [];
  const { unreadSessionIds } = argument as { unreadSessionIds?: unknown };
  return Array.isArray(unreadSessionIds)
    ? unreadSessionIds.filter((id): id is string => typeof id === 'string')
    : [];
}

/**
 * What a row command was invoked on.
 *
 * The sidebar is a webview now, so a native context menu on one of its rows
 * hands the command the row's `data-vscode-context` object rather than a tree
 * node. The same commands are also invoked with a bare session id (from the
 * view's own messages and from other extension code), so both shapes are
 * accepted and anything else names nothing.
 */
export interface RowCommandTarget {
  sessionId: string | undefined;
  projectPath: string | undefined;
}

export function rowCommandTarget(argument: unknown): RowCommandTarget {
  if (typeof argument === 'string') return { sessionId: argument, projectPath: undefined };
  if (typeof argument !== 'object' || argument === null) {
    return { sessionId: undefined, projectPath: undefined };
  }
  const { sessionId, projectPath } = argument as Partial<RowCommandTarget>;
  return {
    sessionId: typeof sessionId === 'string' ? sessionId : undefined,
    projectPath: typeof projectPath === 'string' ? projectPath : undefined,
  };
}

/**
 * What a project group's bulk-archive command was invoked on: the sessions
 * currently listed under that group and the project's display name, both
 * carried on the row's `data-vscode-context` the way a session row carries
 * its sessionId. There is no bare-string form here — unlike a session or
 * project row, a group command is never invoked from the view's own
 * messages, only from its native context menu.
 */
export interface GroupCommandTarget {
  projectName: string | undefined;
  sessionIds: string[];
}

export function groupCommandTarget(argument: unknown): GroupCommandTarget {
  if (typeof argument !== 'object' || argument === null) {
    return { projectName: undefined, sessionIds: [] };
  }
  const { projectName, sessionIds } = argument as {
    projectName?: unknown;
    sessionIds?: unknown;
  };
  return {
    projectName: typeof projectName === 'string' ? projectName : undefined,
    sessionIds: Array.isArray(sessionIds)
      ? sessionIds.filter((id): id is string => typeof id === 'string')
      : [],
  };
}

/**
 * The session a row command was invoked on, or nothing plus a word about why.
 *
 * A row can name a session the host is no longer holding: the daemon removed
 * it, or the connection dropped and took the list with it. Every command that
 * looks one up reports that miss the same way, rather than each falling
 * through to its own feature's complaint — "no worktree branch to merge" for a
 * session that simply is not there any more says the wrong thing.
 */
export function resolveRowSession(
  view: Pick<SidebarViewProvider, 'getSession'>,
  argument: unknown,
): Session | undefined {
  const { sessionId } = rowCommandTarget(argument);
  const session = sessionId === undefined ? undefined : view.getSession(sessionId);
  if (session === undefined) void vscode.window.showWarningMessage(SESSION_GONE_MESSAGE);
  return session;
}

/**
 * The folder a row stands for, for the commands that act on a directory rather
 * than on a session: reveal it in the OS file manager, open it in a window of
 * its own.
 *
 * A project row names its folder outright. A session row names a session, and
 * the folder it is working in is its worktree when it has one — that is the
 * checkout its edits are landing in, and it is the answer a "reveal worktree"
 * has to give — falling back to the project the session belongs to.
 */
export function rowFolderPath(
  view: Pick<SidebarViewProvider, 'getSession'>,
  argument: unknown,
): string | undefined {
  const { projectPath } = rowCommandTarget(argument);
  if (projectPath !== undefined && projectPath !== '') return projectPath;
  // An empty path is a path nothing can be done with, so it is treated as the
  // absence it is rather than handed to Uri.file to become the process's own
  // working directory. That goes for a worktree path too, which is why the
  // fallback is written out rather than left to ?? — an empty string is not
  // nullish and would take the fallback with it.
  const session = projectPath === undefined ? resolveRowSession(view, argument) : undefined;
  if (session === undefined) {
    if (projectPath !== undefined) void vscode.window.showWarningMessage(NO_FOLDER_MESSAGE);
    return undefined;
  }
  const worktree = session.worktreePath;
  const folder = worktree === undefined || worktree === '' ? session.project.rootPath : worktree;
  if (folder === undefined || folder === '') {
    void vscode.window.showWarningMessage(NO_FOLDER_MESSAGE);
    return undefined;
  }
  return folder;
}

/** What a folder command says when the row it was invoked on names no folder. */
export const NO_FOLDER_MESSAGE = 'SessionPlane: that row has no folder on disk';

/** Absolute paths of the open workspace folders. */
export function workspaceRoots(): string[] {
  return (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath);
}

/**
 * The stored scope, or the default. A value written by a newer build (or a
 * hand-edited state file) that this one does not know is ignored rather than
 * filtering the list by a rule with no chip to undo it.
 */
function readStoredScope(context: vscode.ExtensionContext): SessionScope {
  const stored = context.workspaceState.get<string>(SCOPE_STATE_KEY);
  return SESSION_SCOPES.find((scope) => scope === stored) ?? DEFAULT_SCOPE;
}
