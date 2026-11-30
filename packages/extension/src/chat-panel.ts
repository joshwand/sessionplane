// One WebviewPanel per session. Subscribes through the daemon client, forwards
// snapshot/append/replace/delta/permission traffic, and services composer
// requests (send with auto-resume, interrupt, file suggestions, file opens).

import { basename, isAbsolute, join, resolve } from 'node:path';

import * as vscode from 'vscode';

import type { AgentProvider, Attachment, ChainSummary, ChatItem, DetachedJob, ModelCatalogEntry, ModelShortlist, ModelShortlistKey, ProviderProfile, RpcRequestMap, Session, TaskNode, TaskRef } from '@sessionplane/protocol';
import { FILE_SEARCH_LIMIT, RpcErrorCodes } from '@sessionplane/protocol';

import { DaemonRpcError, type DaemonClient } from './daemon-client.js';
import {
  ActiveEditorTracker,
  selectionAttachment,
  selectionLines,
  type CapturedRange,
  type SelectionCapture,
} from './editor-selection.js';
import { isDirectory, pickFromDirectory } from './directory-pick.js';
import { openFileHistoryDiff } from './file-history-diff.js';
import { isNetworkPath, readImageAsDataUri } from './image-reader.js';
import { resolveProjectPaths } from './resolve-paths.js';
import { PermissionNotificationController } from './permission-notification.js';
import { sendFailureMessage, stopTaskFailureMessage, subagentTranscriptFailureMessage } from './task-errors.js';
import { formatLatencyTrace, LATENCY_TRACE_ENABLED } from './latency-trace.js';
import { fetchRemoteImageAsDataUri } from './remote-image-fetch.js';
import { REMOTE_IMAGE_HOSTS_SETTING, readRemoteImageHosts } from './remote-image-hosts.js';
import { webviewHtml } from './webview-html.js';

/** Human-readable text for a caught error: the message for Error instances, String() otherwise. */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Shown when the daemon predates sessions.settings and answers MethodNotFound. */
const OUTDATED_DAEMON_SETTINGS_MESSAGE =
  'This daemon does not support reading settings yet. Restart the daemon to pick up the update.';

/** Shown when the daemon predates files.search and answers MethodNotFound. */
const OUTDATED_DAEMON_FILE_SEARCH_MESSAGE =
  'This daemon does not support file mentions yet. Restart the daemon to pick up the update.';

/** Custom editor view type of the chat panels. */
/** Delay before a viewed, unread session is marked read, so bursts of updates cost one RPC. */
const MARK_READ_DEBOUNCE_MS = 500;

const CHAT_VIEW_TYPE = 'vsagent.chat';
/** File-name suffix of the legacy virtual document URI, still parsed so restored tabs resolve. */
const CHAT_DOCUMENT_SUFFIX = '.vsagent-session';
/** URI scheme of the virtual document each chat panel opens. */
const CHAT_DOCUMENT_SCHEME = 'vsagent-session';
/** Path separator between the session id and the title in a chat document URI. */
const CHAT_DOCUMENT_SEPARATOR = '/';
/** Replaces path separators and control characters inside a title used as a URI segment. */
const TITLE_SEGMENT_REPLACEMENT = '-';

/** Shown when the attach-selection command runs with no chat panel to attach to. */
const NO_CHAT_PANEL_MESSAGE = 'Open an agent chat first, then attach the selection to it.';

/** Tab label for a session that has no title of its own yet. */
const DEFAULT_PANEL_TITLE = 'Agent Chat';

/**
 * Longest tab label the panel will set. A session title is a whole sentence
 * about the work, far wider than a tab; VS Code would drop the middle of it
 * and the hover tooltip would carry the rest, so the label is cut here to a
 * length that reads as one phrase.
 */
const MAX_PANEL_TITLE_LENGTH = 40;

/** Marks a label that was cut, and costs one of the characters the label may use. */
const TITLE_ELLIPSIS = '…';

/**
 * Tab label for a session. Titles come from the transcript, so they arrive
 * empty while a session is still unnamed, can contain newlines when the first
 * prompt was multi-line, and can run to any length.
 *
 * The cut counts characters rather than UTF-16 units, so an emoji straddling
 * the limit is dropped whole instead of leaving half a surrogate pair behind.
 */
export function panelTitle(title: string | undefined): string {
  const collapsed = (title ?? '').replace(/\s+/g, ' ').trim();
  if (collapsed === '') return DEFAULT_PANEL_TITLE;
  const characters = [...collapsed];
  if (characters.length <= MAX_PANEL_TITLE_LENGTH) return collapsed;
  const kept = characters
    .slice(0, MAX_PANEL_TITLE_LENGTH - 1)
    .join('')
    .trimEnd();
  return `${kept}${TITLE_ELLIPSIS}`;
}

/**
 * Document URI of a session's chat tab: `vsagent-session:/<id>/<title>`. The
 * path ends in the title, so VS Code labels a tab it has not resolved yet
 * (a background tab after window restore) with the title instead of an id.
 */
export function chatDocumentUri(sessionId: string, title: string | undefined): vscode.Uri {
  // eslint-disable-next-line no-control-regex
  const segment = panelTitle(title).replace(/[/\\\u0000-\u001f\u007f]/g, TITLE_SEGMENT_REPLACEMENT);
  return vscode.Uri.from({
    scheme: CHAT_DOCUMENT_SCHEME,
    path: `/${encodeURIComponent(sessionId)}${CHAT_DOCUMENT_SEPARATOR}${segment}`,
  });
}

/** Session id of a chat document URI, in the current form or the legacy `/<id>.vsagent-session` form. */
export function sessionIdFromChatUri(uri: vscode.Uri): string {
  const path = uri.path.startsWith('/') ? uri.path.slice(1) : uri.path;
  const separator = path.indexOf(CHAT_DOCUMENT_SEPARATOR);
  const encoded = separator >= 0
    ? path.slice(0, separator)
    : path.endsWith(CHAT_DOCUMENT_SUFFIX) ? path.slice(0, -CHAT_DOCUMENT_SUFFIX.length) : path;
  return decodeURIComponent(encoded);
}

type ViewMessage =
  | { type: 'keepOpen' }
  | { type: 'openSession'; sessionId: string }
  | { type: 'ready' }
  | { type: 'send'; text: string; attachments?: Attachment[]; clientMessageId?: string }
  | { type: 'sessionCommand'; command: 'compact' | 'rename'; text: string }
  | { type: 'interrupt' }
  | { type: 'interruptAndSend'; text: string; attachments?: Attachment[]; clientMessageId?: string }
  | { type: 'latencyTrace'; id: string; marks: Record<string, number>; appendedItemId?: string }
  | {
      type: 'respondPermission';
      requestId: string;
      behavior: 'allow' | 'deny';
      updatedInput?: unknown;
      message?: string;
    }
  | { type: 'queryFiles'; query: string }
  | { type: 'captureSelection' }
  | { type: 'openFile'; path: string; line?: number }
  | { type: 'readImage'; requestId: string; path: string }
  | { type: 'fetchImage'; requestId: string; url: string }
  | { type: 'resolvePaths'; requestId: string; paths: string[] }
  | { type: 'openDiff'; path: string; toolUseId: string; timestamp?: string }
  | { type: 'setPermissionMode'; mode: string }
  | { type: 'setModel'; model: string }
  | { type: 'toggleModelStar'; modelId: string; starred: boolean }
  | { type: 'setProfile'; profileId: string | null }
  | { type: 'getSettings' }
  | { type: 'forkFrom'; atUuid: string }
  | { type: 'loadEarlier'; cursor: string }
  | { type: 'loadSubagentTranscript'; agentId?: string; toolUseId?: string }
  | { type: 'openTaskTranscript'; ref: TaskRef }
  | { type: 'readJobOutput'; jobId: string }
  | { type: 'feedJobOutput'; jobId: string; targetSessionId: string; expectedProcStart?: string; requestId: string }
  | { type: 'sampleJobOutput'; jobId: string; targetSessionId: string; expectedProcStart?: string; requestId: string }
  | { type: 'setJobSampling'; jobId: string; mode: 'off' | 'manual'; targetSessionId: string; expectedProcStart?: string; requestId: string }
  | { type: 'stopJob'; jobId: string; expectedProcStart: string; requestId: string }
  | { type: 'stopTaskExact'; ref: TaskRef; expectedExecutionId: string; requestId: string }
  | { type: 'stopTask'; taskId: string };

/**
 * A subagent the chat panel is asked to show read-only. Either identifier
 * addresses the sidecar, matching the `sessions.subagentTranscript` params:
 * the agentId names the sidecar file, and the toolUseId reaches the roughly
 * one subagent in three whose sidecar carries no metadata naming an agentId.
 */
export interface SubagentView {
  label: string;
  agentId?: string;
  toolUseId?: string;
}

/**
 * One transcript record a chat panel is asked to scroll to and mark, from a
 * search hit's own uuid/cursor (B43 increment 4).
 */
export interface JumpTarget {
  uuid: string;
  cursor: string;
}

/** Longest model ID accepted from a webview star toggle. */
const MODEL_ID_MAX_LENGTH = 512;

function sameShortlistKey(a: ModelShortlistKey, b: ModelShortlistKey): boolean {
  if ('profileId' in a) return 'profileId' in b && a.profileId === b.profileId;
  return 'provider' in b && a.provider === b.provider;
}

/** One row of the composer's provider-profile picker; mirrors the webview's ComposerProfileOption. */
export interface ComposerProfileOption {
  /** `null` marks the CLI-auth row: no profile, no stored credential. */
  id: string | null;
  label: string;
  /** The model the switch would run on, when known. */
  detail?: string;
  /** Set when the row cannot be chosen right now (e.g. missing credential). */
  unavailableReason?: string;
}

/** Outcome of resolving a composer profile pick against cwd-scoped settings. */
export type SetProfileResolution =
  | {
      ok: true;
      profile?: ProviderProfile;
      profileSecret?: string;
      profileFallbacks?: RpcRequestMap['profiles.set']['params']['profileFallbacks'];
    }
  | { ok: false; error: string };

/** Profile launch context is client-owned because the daemon deliberately does not persist secrets. */
export interface SessionProfileAccess {
  resolve(
    sessionId: string,
    cwd?: string,
  ): Promise<{ profile?: ProviderProfile; profileSecret?: string; env?: Record<string, string> } | undefined>;
  /**
   * Whether the profile may be sent to discovery with its stored credential:
   * false when the profile is defined in workspace or folder settings of an
   * untrusted workspace, in which case discovery is skipped entirely. Absent
   * means not allowed: discovery is skipped.
   */
  credentialTrusted?(profile: ProviderProfile, cwd?: string): boolean;
  copy?(sourceSessionId: string, targetSessionId: string): Promise<void> | void;
  /**
   * Composer profile-select rows serving this session's agent, from
   * cwd-scoped resolved profile preferences, plus an unprofiled row.
   */
  options?(
    session: Pick<Session, 'sessionId' | 'provider' | 'model' | 'activeProfileId'>,
    cwd?: string,
  ): Promise<{ profiles: ComposerProfileOption[]; currentProfileId: string | null }>;
  /** Resolve a composer profile pick (`null` = unprofiled) against cwd-scoped settings. */
  setProfile?(
    sessionId: string,
    profileId: string | null,
    provider: AgentProvider,
    cwd?: string,
  ): Promise<SetProfileResolution>;
  /** Persist (or, for `null`, clear) the session's stored profile mapping after a successful switch. */
  persistProfile?(sessionId: string, profileId: string | null): Promise<void>;
}

/** One composer model row per catalog entry, carrying context length and pricing when known. */
function composerModelRows(catalog: readonly ModelCatalogEntry[]): RpcRequestMap['models.list']['result']['models'] {
  return catalog.map((entry) => ({
    value: entry.id,
    displayName: entry.displayName ?? entry.id,
    description: entry.canonical,
    ...(entry.contextLength === undefined ? {} : { contextLength: entry.contextLength }),
    ...(entry.pricing === undefined ? {} : { pricing: entry.pricing }),
  }));
}

export class ChatPanels {
  private readonly sessionRoots = new Map<string, string>();
  private readonly panels = new Map<string, vscode.WebviewPanel>();
  private readonly codexSessions = new Set<string>();
  private readonly editorProvider: vscode.Disposable;
  // Serialize requests so a double-click promotes the editor after its first
  // click has finished opening it, including a cold webview initialization.
  private opening: Promise<void> = Promise.resolve();
  private readonly resumed = new Set<string>();
  /**
   * A model picked on a session with no live runner. Setting the composer
   * model normally goes straight to the running runner; on a done session
   * that would force an immediate resume just to apply it. Instead the pick
   * is held here and passed to sessions.resume the next time the session is
   * resumed (normally the next send), so the first turn runs on it.
   */
  private readonly pendingModels = new Map<string, string>();
  /** Sessions whose last posted models list was empty; refetched once attached. */
  private readonly emptyModelLists = new Set<string>();
  // Bumped whenever a session's composer catalog request starts or its profile
  // changes, so a slower discovery result can tell it has been superseded.
  private readonly modelCatalogGeneration = new Map<string, number>();
  /** Daemon shortlist key of each open panel's current model catalog (profile when it has one, else provider). */
  private readonly shortlistKeys = new Map<string, ModelShortlistKey>();
  private shortlistCapable: boolean | undefined;
  /** Toasts awaiting a choice in this VS Code window. */
  private readonly permissionNotifications = new PermissionNotificationController();
  /** Session whose panel was last focused, for commands that target "the chat". */
  private lastFocusedSessionId: string | undefined;
  /**
   * Subagent views asked for against a panel that had not booted yet. A fresh
   * panel's webview is not listening when open() returns, so the request waits
   * here and goes out on the view's own ready handshake.
   */
  private readonly pendingSubagents = new Map<string, SubagentView>();
  /**
   * Jump targets asked for against a panel whose webview is not listening
   * yet — the same "fresh panel, ready handshake still in flight" gap
   * pendingSubagents exists for. A second jump asked for before the first's
   * ready arrives replaces it, since only the most recent one is still
   * wanted.
   */
  private readonly pendingJumps = new Map<string, JumpTarget>();
  /**
   * Sessions whose panel has completed the webview's ready handshake. A
   * panel's existence in `panels` says nothing about whether its webview is
   * listening yet, so `openSubagent` keys on this set rather than on panel
   * existence.
   */
  private readonly readyPanels = new Set<string>();
  /** Remote image hosts each panel's CSP was built with; the CSP cannot change after creation. */
  /** Each refresh owns one async epoch; late replies must not overwrite newer facts. */
  private readonly workProjectionGeneration = new Map<string, number>();
  /** A control may rely only on the resource whose current snapshot loaded. */
  private readonly workProjectionResources = new Map<string, { tasks: boolean; jobs: boolean }>();
  private readonly dockActionKeys = new Set<string>();
  /** Jobs visible in each session-scoped list; removals have no provenance to re-filter. */
  private readonly workProjectionJobIds = new Map<string, Set<string>>();
  /** Fence a slow output read behind a newer disclosure/read for the same job. */
  private readonly jobOutputGeneration = new Map<string, number>();
  private readonly editors = new ActiveEditorTracker();
  /**
   * Kept so the tracker subscription is torn down with the manager. The
   * composer's capture control is disabled when there is nothing to capture,
   * which only works if every panel hears about the change.
   */
  private readonly editorStateSubscription = this.editors.onDidChange(() => this.broadcastEditorState());
  /** True while disposeAll runs, so closes it causes are logged as shutdown rather than user closes. */
  private disposingAll = false;
  /** Logs the tab state (preview/pinned) of each closed chat tab. */
  private readonly tabCloseSubscription: vscode.Disposable;
  /** Latest session snapshot per open panel; `unread` decides whether a mark-read RPC is needed. */
  private readonly latestSessions = new Map<string, Session>();
  /** URI each resolved panel's document was opened with; reopening reuses it so the tab is not duplicated. */
  private readonly documentUris = new Map<string, vscode.Uri>();
  private readonly markReadTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly windowStateSubscription: vscode.Disposable;
  /**
   * Pushes the validated remote image host list to every ready chat webview.
   * The CSP is fixed when a panel's HTML is set, so a host added later is
   * withheld from the webview until the panel is reopened (it would be blocked
   * by the CSP); a removed host stops rendering at once.
   */
  private readonly imageHostsSubscription = vscode.workspace.onDidChangeConfiguration((event) => {
    if (!event.affectsConfiguration(REMOTE_IMAGE_HOSTS_SETTING)) return;
    for (const sessionId of this.readyPanels) this.postRemoteImageHosts(this.panels.get(sessionId));
  });

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly client: DaemonClient,
    private readonly log: (message: string) => void,
    private readonly sessionProfiles?: SessionProfileAccess,
  ) {
    this.windowStateSubscription = vscode.window.onDidChangeWindowState(() => {
      for (const sessionId of this.panels.keys()) this.scheduleMarkRead(sessionId);
    });
    this.tabCloseSubscription = vscode.window.tabGroups.onDidChangeTabs((event) => {
      for (const tab of event.closed) {
        if (!(tab.input instanceof vscode.TabInputCustom) || tab.input.viewType !== CHAT_VIEW_TYPE) continue;
        const sessionId = sessionIdFromChatUri(tab.input.uri);
        this.log(`chat tab closed session=${sessionId} at=${new Date().toISOString()} reason=${this.closeReason()} isPreview=${tab.isPreview} isPinned=${tab.isPinned}`);
      }
    });
    this.editorProvider = vscode.window.registerCustomEditorProvider(CHAT_VIEW_TYPE, {
      openCustomDocument: (uri) => ({ uri, dispose() {} }),
      resolveCustomEditor: (document, panel) => {
        const sessionId = sessionIdFromChatUri(document.uri);
        this.documentUris.set(sessionId, document.uri);
        this.initializePanel(sessionId, panel);
      },
    }, {
      webviewOptions: { retainContextWhenHidden: true, enableFindWidget: true },
      supportsMultipleEditorsPerDocument: false,
    });
  }

  routeEvent(method: 'chat.append' | 'chat.replace', params: { sessionId: string; item: ChatItem }): void {
    const panel = this.panels.get(params.sessionId);
    if (panel === undefined) return;
    void panel.webview.postMessage({
      type: method === 'chat.append' ? 'append' : 'replace',
      item: params.item,
    });
  }

  routeDelta(params: { sessionId: string; channel: 'text' | 'thinking'; textDelta: string }): void {
    const panel = this.panels.get(params.sessionId);
    if (panel === undefined) return;
    void panel.webview.postMessage({
      type: 'delta',
      channel: params.channel,
      textDelta: params.textDelta,
    });
  }

  routePermissionRequest(request: { sessionId: string; requestId: string; toolName: string; input: unknown }): void {
    const panel = this.panels.get(request.sessionId);
    if (panel !== undefined) {
      void panel.webview.postMessage({
        type: 'permission',
        requestId: request.requestId,
        toolName: request.toolName,
        input: request.input,
      });
    }
    // Surface a toast too, in case the panel is hidden.
    if ((panel === undefined || !panel.visible) && vscode.window.state.focused) {
      this.permissionNotifications.present(
        request,
        {
          show: (message, ...items) => vscode.window.showInformationMessage(message, ...items),
          respond: (response) => {
            void this.client
              .call('permissions.respond', {
                sessionId: request.sessionId,
                requestId: request.requestId,
                ...response,
              })
              .catch((error) => this.log(`permission respond failed: ${String(error)}`));
          },
          openChat: () => void this.open(request.sessionId),
        },
      );
    }
  }

  routePermissionResolved(params: { sessionId: string; requestId: string }): void {
    this.permissionNotifications.resolve(params);
    const panel = this.panels.get(params.sessionId);
    if (panel === undefined) return;
    void panel.webview.postMessage({
      type: 'permissionResolved',
      requestId: params.requestId,
    });
  }

  /**
   * Marks the session read once its panel is being looked at: visible, in a
   * focused window, with the latest known session unread. Does nothing when
   * `unread` is absent (an older daemon) or false.
   */
  private scheduleMarkRead(sessionId: string): void {
    const panel = this.panels.get(sessionId);
    if (panel === undefined || !panel.visible || !vscode.window.state.focused) return;
    if (this.latestSessions.get(sessionId)?.unread !== true) return;
    if (this.markReadTimers.has(sessionId)) return;
    this.markReadTimers.set(
      sessionId,
      setTimeout(() => {
        this.markReadTimers.delete(sessionId);
        const current = this.panels.get(sessionId);
        if (current === undefined || !current.visible || !vscode.window.state.focused) return;
        if (this.latestSessions.get(sessionId)?.unread !== true) return;
        void this.client
          .call('sessions.markRead', { sessionIds: [sessionId], read: true })
          .catch((error) => this.log(`mark read failed for ${sessionId}: ${String(error)}`));
      }, MARK_READ_DEBOUNCE_MS),
    );
  }

  routeSessionUpdate(session: Session): void {
    if (this.panels.has(session.sessionId)) {
      this.latestSessions.set(session.sessionId, session);
      this.scheduleMarkRead(session.sessionId);
    }
    // A session whose runner errored or exited (surfaced here as status
    // 'error' or 'done'; the daemon's own 'exited' runner state maps to
    // 'done' before reaching the extension, see mapRunnerStatus in
    // server.ts) is no longer attached, however this panel's `resumed` set
    // still remembers it if the panel never sent or set a model afterwards.
    // Clearing it here — not only on a failed send/setModel/setProfile call —
    // means the next action against this session resumes it instead of
    // reaching a dead runner and failing NotAttached first. This never
    // touches `pendingModels`: that map is read (and cleared) independently
    // by ensureResumed once the resume it is waiting for actually happens.
    if (session.status === 'error' || session.status === 'done') {
      this.resumed.delete(session.sessionId);
    }
    const panel = this.panels.get(session.sessionId);
    if (panel === undefined) return;
    // Until the session resumes, the composer shows the pending pick rather
    // than the last recorded model: otherwise a session.updated arriving from
    // some other cause (a daemon restart's list refresh, another window) would
    // revert the picker to the stale value the pick is meant to replace.
    const pendingModel = this.pendingModels.get(session.sessionId);
    const outgoing = pendingModel !== undefined ? { ...session, model: pendingModel } : session;
    void panel.webview.postMessage({ type: 'session', session: outgoing });
    // The tab was labelled from the title the session had when the panel
    // subscribed, which for a new session is a placeholder. Every later update
    // carries the current title, so the tab follows a rename however many
    // times the session is renamed.
    this.setPanelTitle(panel, session.title);
    // A fresh daemon has no model list until a runner attaches; once this
    // session reports attached, retry the fetch that came back empty.
    if (session.liveness === 'attached' && this.emptyModelLists.has(session.sessionId)) {
      this.emptyModelLists.delete(session.sessionId);
      void this.postModels(session.sessionId, panel);
    }
    // The active profile can change out from under the composer (a daemon
    // quota fallback, or the tail of this panel's own setProfile handling),
    // so every session update re-syncs the picker rather than only the ones
    // this panel caused itself.
    void this.postProfiles(session, panel);
  }

  /**
   * Point a panel's tab at the session's current title. A hidden panel takes
   * the write like any other: the tab label does not depend on the webview
   * being visible.
   *
   * The extension host throws on every member of a disposed panel, this one
   * included, and there is no guard here because a disposed panel cannot reach
   * it. Closing a tab fires onDidDispose synchronously, and that handler drops
   * the panel from `panels`, so anything reading a panel out of the map holds
   * a live one. Anything holding a panel across an await asks `stillOpen`
   * first, which is the case the map cannot speak for.
   */
  private setPanelTitle(panel: vscode.WebviewPanel, title: string | undefined): void {
    panel.title = panelTitle(title);
  }

  /**
   * Fetch and post the model list; best-effort, tracks empty results for retry.
   * A profiled session posts its configured catalog at once, then replaces it
   * with the discovered catalog when `models.discover` returns; this method
   * resolves after the configured post without waiting for discovery.
   */
  private async postModels(sessionId: string, panel: vscode.WebviewPanel): Promise<void> {
    try {
      const generation = this.bumpModelCatalogGeneration(sessionId);
      const launch = await this.sessionProfiles?.resolve(sessionId, this.sessionRoots.get(sessionId));
      if (launch?.profile !== undefined) {
        if (!this.stillOpen(sessionId, panel) || this.modelCatalogGeneration.get(sessionId) !== generation) return;
        void panel.webview.postMessage({ type: 'models', models: composerModelRows(launch.profile.catalog) });
        void this.postShortlist(sessionId, panel, generation, { profileId: launch.profile.id });
        this.emptyModelLists.delete(sessionId);
        void this.postDiscoveredModels(sessionId, panel, generation, launch.profile, launch.profileSecret);
        return;
      }
      const { models } = await this.client.call('models.list', { sessionId });
      if (!this.stillOpen(sessionId, panel) || this.modelCatalogGeneration.get(sessionId) !== generation) return;
      void panel.webview.postMessage({ type: 'models', models });
      // A recorded profile that did not resolve keeps its own shortlist rather than the provider's.
      const recordedProfileId = this.latestSessions.get(sessionId)?.activeProfileId;
      void this.postShortlist(sessionId, panel, generation, recordedProfileId !== undefined
        ? { profileId: recordedProfileId }
        : { provider: this.codexSessions.has(sessionId) ? 'codex' : 'claude' });
      if (models.length === 0) this.emptyModelLists.add(sessionId);
      else this.emptyModelLists.delete(sessionId);
    } catch (error) {
      this.log(`models list failed for ${sessionId}: ${String(error)}`);
    }
  }

  /**
   * Record the panel's shortlist key and post its starred and recent models.
   * Sends nothing when the daemon lacks the shortlist capability, the request
   * fails, or a newer catalog request (such as a profile switch) supersedes it.
   */
  private async postShortlist(sessionId: string, panel: vscode.WebviewPanel, generation: number, key: ModelShortlistKey): Promise<void> {
    if (!this.stillOpen(sessionId, panel) || this.modelCatalogGeneration.get(sessionId) !== generation) return;
    this.shortlistKeys.set(sessionId, key);
    try {
      if (!(await this.shortlistSupported())) return;
      const shortlist = await this.client.call('models.shortlist.get', { key });
      if (!this.stillOpen(sessionId, panel) || this.modelCatalogGeneration.get(sessionId) !== generation) return;
      void panel.webview.postMessage({ type: 'modelShortlist', key, shortlist });
    } catch (error) {
      this.log(`model shortlist failed for ${sessionId}: ${String(error)}`);
    }
  }

  /** Capability of the current daemon connection; cached after the first successful status and cleared on reconnect. */
  private async shortlistSupported(): Promise<boolean> {
    if (this.shortlistCapable !== undefined) return this.shortlistCapable;
    const status = await this.client.call('daemon.status', {});
    this.shortlistCapable = status.capabilities?.modelShortlist !== undefined;
    return this.shortlistCapable;
  }

  /** Re-post a changed shortlist to every panel whose current key matches. */
  routeModelShortlistChanged(key: ModelShortlistKey, shortlist: ModelShortlist): void {
    for (const [sessionId, panel] of this.panels) {
      const current = this.shortlistKeys.get(sessionId);
      if (current === undefined || !sameShortlistKey(current, key)) continue;
      void panel.webview.postMessage({ type: 'modelShortlist', key, shortlist });
    }
  }

  private bumpModelCatalogGeneration(sessionId: string): number {
    const generation = (this.modelCatalogGeneration.get(sessionId) ?? 0) + 1;
    this.modelCatalogGeneration.set(sessionId, generation);
    return generation;
  }

  /**
   * Replace the composer's configured catalog with the profile's discovered
   * one. Any failure, an empty result, a closed panel or a superseded request
   * leaves the configured catalog in place. A profile whose credential is not
   * trusted for its workspace is never sent to discovery, so the configured
   * catalog stands; the daemon's ambient credentials are never used for it.
   */
  private async postDiscoveredModels(
    sessionId: string,
    panel: vscode.WebviewPanel,
    generation: number,
    profile: ProviderProfile,
    secret: string | undefined,
  ): Promise<void> {
    if (this.sessionProfiles?.credentialTrusted?.(profile, this.sessionRoots.get(sessionId)) !== true) return;
    try {
      const result = await this.client.call('models.discover', {
        profile,
        ...(secret !== undefined ? { credential: secret } : {}),
      });
      if (!this.stillOpen(sessionId, panel) || this.modelCatalogGeneration.get(sessionId) !== generation) return;
      if (result.catalog.length === 0) return;
      void panel.webview.postMessage({ type: 'models', models: composerModelRows(result.catalog) });
    } catch (error) {
      this.log(`models discover failed for ${sessionId}: ${String(error)}`);
    }
  }

  /**
   * Fetch and post the composer's provider-profile rows; best-effort, same
   * shape of failure handling as postModels. A missing `sessionProfiles`
   * (tests, or a build predating profile support) simply sends nothing —
   * the composer's picker stays hidden rather than showing a broken one.
   */
  private async postProfiles(session: Session, panel: vscode.WebviewPanel): Promise<void> {
    try {
      const result = await this.sessionProfiles?.options?.(session, this.sessionRoots.get(session.sessionId));
      if (result === undefined) return;
      void panel.webview.postMessage({
        type: 'profiles',
        profiles: result.profiles,
        currentProfileId: result.currentProfileId,
      });
    } catch (error) {
      this.log(`profiles list failed for ${session.sessionId}: ${String(error)}`);
    }
  }

  /**
   * Fetch and post the session's resolved settings chain. Read-only, so it
   * deliberately does not resume the session: a cold session reports its
   * recoverable settings facts and the on-disk chain.
   */
  private async postSettings(sessionId: string, panel: vscode.WebviewPanel): Promise<void> {
    try {
      const { cwd, applicable, reason, entries, overrides } = await this.client.call('sessions.settings', {
        sessionId,
      });
      void panel.webview.postMessage({
        type: 'settings',
        cwd,
        ...(applicable === undefined ? {} : { applicable }),
        ...(reason === undefined ? {} : { reason }),
        entries,
        overrides,
      });
    } catch (error) {
      if (error instanceof DaemonRpcError && error.code === RpcErrorCodes.MethodNotFound) {
        this.log(`sessions.settings unsupported by this daemon (restart it to pick up new code)`);
        void panel.webview.postMessage({
          type: 'settingsError',
          message: OUTDATED_DAEMON_SETTINGS_MESSAGE,
        });
        return;
      }
      this.log(`settings fetch failed for ${sessionId}: ${String(error)}`);
      void panel.webview.postMessage({
        type: 'settingsError',
        message: `Could not read session settings: ${errorMessage(error)}`,
      });
    }
  }

  /** Re-establish daemon subscriptions after a reconnect. */
  resubscribeAll(): void {
    this.shortlistCapable = undefined;
    this.resumed.clear(); // runners died with the old daemon; resume lazily on next send
    for (const [sessionId, panel] of this.panels) {
      this.invalidateWorkProjection(sessionId);
      // The replacement daemon may reuse revision numbers. Fence the view
      // before either subscription reply can post a fresh projection, so live
      // events received during that round trip are replayed over its snapshot.
      if (this.readyPanels.has(sessionId)) void panel.webview.postMessage({ type: 'workProjectionDisconnected' });
      void this.subscribe(sessionId, panel);
      void this.postWorkProjection(sessionId, panel);
    }
  }

  /** Last verified work facts remain visible while controls are disconnected. */
  workProjectionDisconnected(): void {
    for (const sessionId of this.readyPanels) {
      this.invalidateWorkProjection(sessionId);
      this.panels.get(sessionId)?.webview.postMessage({ type: 'workProjectionDisconnected' });
    }
  }

  /** A daemon connection sequence gap invalidates every resource projection. */
  workProjectionSequenceGap(): void {
    for (const sessionId of this.readyPanels) {
      const panel = this.panels.get(sessionId);
      if (panel !== undefined) {
        this.invalidateWorkProjection(sessionId);
        void panel.webview.postMessage({ type: 'workProjectionSequenceGap' });
        void this.postWorkProjection(sessionId, panel);
      }
    }
  }

  routeWorkEvent(
    method: 'tasks.updated' | 'tasks.removed' | 'job.updated' | 'job.removed',
    params: { node?: TaskNode; ref?: TaskRef; job?: DetachedJob; jobId?: string; revision: string },
  ): void {
    for (const sessionId of this.readyPanels) {
      const panel = this.panels.get(sessionId);
      if (panel === undefined) continue;
      let event: object | undefined;
      if (method === 'tasks.updated' && params.node?.ref.rootSessionId === sessionId) event = { type: 'taskUpdated', node: params.node, revision: params.revision };
      else if (method === 'tasks.removed' && params.ref?.rootSessionId === sessionId) event = { type: 'taskRemoved', ref: params.ref, revision: params.revision };
      else if (method === 'job.updated' && params.job !== undefined) {
        const ids = this.workProjectionJobIds.get(sessionId) ?? new Set<string>();
        if (params.job.provenance.sessionId === sessionId) {
          const reader = params.job.sampling.targetSessionId ?? params.job.provenance.sessionId;
          if (reader === sessionId) {
            ids.add(params.job.jobId); this.workProjectionJobIds.set(sessionId, ids);
            event = { type: 'jobUpdated', job: params.job, revision: params.revision };
          } else {
            // job.updated is projected for its canonical reader. A job stays
            // in its provenance root's list, but this broadcast's unread
            // watermark belongs to another session. jobs.get cannot request
            // the root's reader projection, so reload the scoped list instead.
            this.refreshWorkProjection(sessionId, panel);
          }
        } else {
          // A job can leave a root while a snapshot is in flight. Removals are
          // idempotent in the webview, so forwarding them without trusting the
          // host's membership cache closes both that race and scope changes.
          ids.delete(params.job.jobId);
          event = { type: 'jobRemoved', jobId: params.job.jobId, revision: params.revision };
        }
      } else if (method === 'job.removed' && params.jobId !== undefined) {
        this.workProjectionJobIds.get(sessionId)?.delete(params.jobId);
        event = { type: 'jobRemoved', jobId: params.jobId, revision: params.revision };
      }
      if (event !== undefined) void panel.webview.postMessage({ type: 'workProjectionEvent', event });
    }
  }

  /** Fence events while reloading a root-scoped job projection. */
  private refreshWorkProjection(sessionId: string, panel: vscode.WebviewPanel): void {
    this.invalidateWorkProjection(sessionId);
    void panel.webview.postMessage({ type: 'workProjectionSequenceGap' });
    void this.postWorkProjection(sessionId, panel);
  }

  private async postWorkProjection(sessionId: string, panel: vscode.WebviewPanel): Promise<void> {
    const generation = this.invalidateWorkProjection(sessionId);
    try {
      const status = await this.client.call('daemon.status', {});
      const taskTree = status.capabilities?.taskTree === undefined ? 'unsupported' : 'ready';
      const detachedJobs = status.capabilities?.detachedJobs === undefined ? 'unsupported' : 'ready';
      const [tasks, jobs] = await Promise.all([
        taskTree === 'ready' ? this.loadTasks(sessionId) : Promise.resolve<{ availability: 'unsupported'; nodes: TaskNode[]; snapshotRevision?: string; discoveryComplete: boolean }>({ availability: 'unsupported', nodes: [], discoveryComplete: false }),
        detachedJobs === 'ready' ? this.loadJobs(sessionId) : Promise.resolve<{ availability: 'unsupported'; jobs: DetachedJob[]; snapshotRevision?: string }>({ availability: 'unsupported', jobs: [] }),
      ]);
      if (!this.stillOpen(sessionId, panel) || this.workProjectionGeneration.get(sessionId) !== generation) return;
      this.workProjectionJobIds.set(sessionId, new Set(jobs.jobs.map((job) => job.jobId)));
      const resources = { tasks: tasks.availability === 'ready', jobs: jobs.availability === 'ready' };
      this.workProjectionResources.set(sessionId, resources);
      void panel.webview.postMessage({
        type: 'workProjectionSnapshot', tasks: tasks.nodes, ...(tasks.snapshotRevision === undefined ? {} : { taskRevision: tasks.snapshotRevision }),
        discoveryComplete: tasks.discoveryComplete, jobs: jobs.jobs, ...(jobs.snapshotRevision === undefined ? {} : { jobRevision: jobs.snapshotRevision }),
        taskTree: tasks.availability, detachedJobs: jobs.availability,
      });
    } catch (error) {
      this.log(`work projection refresh failed for ${sessionId}: ${String(error)}`);
      if (this.stillOpen(sessionId, panel) && this.workProjectionGeneration.get(sessionId) === generation) void panel.webview.postMessage({ type: 'workProjectionDisconnected' });
    }
  }

  private invalidateWorkProjection(sessionId: string): number {
    this.workProjectionResources.delete(sessionId);
    const generation = (this.workProjectionGeneration.get(sessionId) ?? 0) + 1;
    this.workProjectionGeneration.set(sessionId, generation); return generation;
  }

  private async loadTasks(sessionId: string): Promise<{ availability: 'ready' | 'unsupported' | 'error'; nodes: TaskNode[]; snapshotRevision?: string; discoveryComplete: boolean }> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const nodes: TaskNode[] = []; let cursor: string | undefined; let firstRevision: string | undefined; let discoveryComplete = false;
        do { const page = await this.client.call('tasks.list', { rootSessionId: sessionId, ...(cursor === undefined ? {} : { cursor }) }); nodes.push(...page.nodes); cursor = page.nextCursor; firstRevision ??= page.snapshotRevision; discoveryComplete = page.discoveryComplete; } while (cursor !== undefined);
        return { availability: 'ready', nodes, ...(firstRevision === undefined ? {} : { snapshotRevision: firstRevision }), discoveryComplete };
      } catch (error) {
        if (error instanceof DaemonRpcError && error.code === RpcErrorCodes.MethodNotFound) return { availability: 'unsupported', nodes: [], discoveryComplete: false };
        if (error instanceof DaemonRpcError && error.code === RpcErrorCodes.TaskSnapshotExpired && attempt === 0) continue;
        this.log(`task projection refresh failed for ${sessionId}: ${String(error)}`); return { availability: 'error', nodes: [], discoveryComplete: false };
      }
    }
    return { availability: 'error', nodes: [], discoveryComplete: false };
  }

  private async loadJobs(sessionId: string): Promise<{ availability: 'ready' | 'unsupported' | 'error'; jobs: DetachedJob[]; snapshotRevision?: string }> {
    try {
      const page = await this.client.call('jobs.list', { sessionId, includeTerminal: true });
      return { availability: 'ready', jobs: page.jobs, snapshotRevision: page.snapshotRevision };
    } catch (error) {
      if (error instanceof DaemonRpcError && error.code === RpcErrorCodes.MethodNotFound) return { availability: 'unsupported', jobs: [] };
      this.log(`job projection refresh failed for ${sessionId}: ${String(error)}`); return { availability: 'error', jobs: [] };
    }
  }

  /**
   * Open a session's chat, optionally jumping to one transcript record inside
   * it once it loads — a search hit's own uuid/cursor (B43 increment 4). An
   * already-open panel is only revealed, not rebuilt, so a jump against it
   * has to be delivered here too rather than left to whatever the panel
   * showed when it first opened.
   */
  async open(sessionId: string, jump?: JumpTarget): Promise<void> {
    return this.openPanel(sessionId, false, jump);
  }

  /**
   * Open from an ordinary sidebar session row, replacing the previous panel
   * opened the same way. Existing durable panels are only revealed and never
   * demoted into the replaceable slot.
   */
  async openSoft(sessionId: string): Promise<void> {
    return this.openPanel(sessionId, true);
  }

  private openPanel(sessionId: string, preview: boolean, jump?: JumpTarget, preserveFocus = preview): Promise<void> {
    const request = this.opening.then(async () => {
      const uri = await this.documentUriFor(sessionId);
      const existing = this.panels.get(sessionId);
      if (jump !== undefined && existing === undefined) this.pendingJumps.set(sessionId, jump);
      this.log(`chat open session=${sessionId} preview=${preview} existing=${existing !== undefined}`);
      try {
        await vscode.commands.executeCommand('vscode.openWith', uri, CHAT_VIEW_TYPE, {
          preview,
          preserveFocus,
          viewColumn: existing?.viewColumn ?? vscode.ViewColumn.Active,
        });
        if (jump !== undefined && existing !== undefined) this.deliverJump(sessionId, existing, jump);
      } catch (error) {
        this.pendingJumps.delete(sessionId);
        throw error;
      }
    });
    this.opening = request.catch((error) => this.log(`open chat failed: ${String(error)}`));
    return request;
  }

  /**
   * URI to open a session's chat with. A session already has at most one tab,
   * and its URI carries the title from when it was opened, so the tab's own URI
   * is reused (resolved panel first, then unresolved restored tabs); a new
   * URI with the current title is built only when no tab exists.
   */
  private async documentUriFor(sessionId: string): Promise<vscode.Uri> {
    const resolved = this.documentUris.get(sessionId);
    if (resolved !== undefined) return resolved;
    for (const group of vscode.window.tabGroups.all) {
      for (const tab of group.tabs) {
        if (tab.input instanceof vscode.TabInputCustom && tab.input.viewType === CHAT_VIEW_TYPE
          && sessionIdFromChatUri(tab.input.uri) === sessionId) return tab.input.uri;
      }
    }
    return chatDocumentUri(sessionId, await this.knownTitle(sessionId));
  }

  /** Best known title of a session: the open snapshot, else the daemon's session list. */
  private async knownTitle(sessionId: string): Promise<string | undefined> {
    const latest = this.latestSessions.get(sessionId);
    if (latest !== undefined) return latest.title;
    try {
      const sessions = await this.client.call('sessions.list', {});
      return Array.isArray(sessions) ? sessions.find((session) => session.sessionId === sessionId)?.title : undefined;
    } catch (error) {
      this.log(`title lookup failed for ${sessionId}: ${String(error)}`);
      return undefined;
    }
  }

  private initializePanel(sessionId: string, panel: vscode.WebviewPanel): void {
    panel.title = DEFAULT_PANEL_TITLE;
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.file(this.context.asAbsolutePath('dist'))],
    };
    this.panels.set(sessionId, panel);
    this.lastFocusedSessionId = sessionId;
    panel.onDidChangeViewState(() => {
      this.scheduleMarkRead(sessionId);
      if (panel.active) {
        this.lastFocusedSessionId = sessionId;
        void vscode.commands.executeCommand('setContext', 'vsagent.codexChat', this.codexSessions.has(sessionId));
      }
    });
    panel.onDidDispose(() => {
      this.log(`chat close session=${sessionId} at=${new Date().toISOString()} reason=${this.closeReason()}`);
      this.panels.delete(sessionId);
      this.documentUris.delete(sessionId);
      this.latestSessions.delete(sessionId);
      clearTimeout(this.markReadTimers.get(sessionId));
      this.markReadTimers.delete(sessionId);
      this.sessionRoots.delete(sessionId);
      this.emptyModelLists.delete(sessionId);
      this.modelCatalogGeneration.delete(sessionId);
      this.shortlistKeys.delete(sessionId);
      this.pendingSubagents.delete(sessionId);
      this.pendingJumps.delete(sessionId);
      this.readyPanels.delete(sessionId);
      this.codexSessions.delete(sessionId);
      if (this.lastFocusedSessionId === sessionId) {
        this.lastFocusedSessionId = undefined;
        void vscode.commands.executeCommand('setContext', 'vsagent.codexChat', false);
      }
      void this.client.call('sessions.unsubscribe', { sessionId }).catch(() => undefined);
    });

    panel.webview.onDidReceiveMessage((message: ViewMessage) => {
      void this.onViewMessage(sessionId, panel, message);
    });

    panel.webview.html = this.html(panel.webview);
  }

  /**
   * Post a jump to a panel's webview if it is listening, or queue it for the
   * ready handshake if not — the panel can exist in `panels` well before its
   * webview has finished booting, which openSubagent's own pendingSubagents
   * queue exists for the same reason.
   *
   * `readyPanels` gets the session added to it before `subscribe`'s snapshot
   * round trip finishes (see the 'ready' case below), so a jump asked for in
   * that narrow window is posted ahead of the snapshot it needs. The webview
   * sees no rows and no earlier cursor yet, so it drops the jump rather than
   * mis-scrolling — the same race openSubagent already carries for
   * showSubagent, not one this queue introduces.
   */
  private deliverJump(sessionId: string, panel: vscode.WebviewPanel, jump: JumpTarget): void {
    if (!this.readyPanels.has(sessionId)) {
      this.pendingJumps.set(sessionId, jump);
      return;
    }
    void panel.webview.postMessage({
      type: 'jumpTo',
      uuid: jump.uuid,
      cursor: jump.cursor,
    });
  }

  /**
   * Show one subagent's sidecar transcript in its parent session's chat panel,
   * opening or revealing that panel first. A sidecar is not a session — it
   * cannot be resumed or driven — so this is the read-only route a task row
   * with no live handle takes.
   */
  async openSubagent(sessionId: string, view: SubagentView): Promise<void> {
    await this.open(sessionId);
    const panel = this.panels.get(sessionId);
    if (panel === undefined) return;
    // A panel's presence in `panels` does not mean its webview is listening:
    // that starts only once its ready handshake arrives. Until then, queue
    // the request, overwriting any earlier one still waiting, so a second
    // click on the same session before ready replaces the first rather than
    // racing it.
    if (!this.readyPanels.has(sessionId)) {
      this.pendingSubagents.set(sessionId, view);
      return;
    }
    void panel.webview.postMessage({ type: 'showSubagent', ...view });
  }

  private async onViewMessage(sessionId: string, panel: vscode.WebviewPanel, message: ViewMessage): Promise<void> {
    if (this.codexSessions.has(sessionId) && ['captureSelection', 'openDiff', 'forkFrom'].includes(message.type)) {
      void panel.webview.postMessage({ type: 'error', message: 'This control applies to Claude sessions only.' });
      return;
    }
    if (this.codexSessions.has(sessionId) && message.type === 'send' && message.text.trimStart().startsWith('/')) {
      void panel.webview.postMessage({ type: 'sendFailed', message: 'This Codex slash command is unavailable here. Only /compact and /rename [name] are supported.' });
      return;
    }
    const renameName = message.type === 'sessionCommand' && message.command === 'rename'
      ? /^\/rename\s+(.+)$/s.exec(message.text.trim())?.[1]?.trim()
      : undefined;
    const validNativeCommand = message.type === 'sessionCommand' &&
      (message.command === 'compact'
        ? message.text.trim() === '/compact'
        : message.command === 'rename' && (message.text.trim() === '/rename' || (renameName !== undefined && renameName.length > 0)));
    if (message.type === 'sessionCommand' && (!this.codexSessions.has(sessionId) || !validNativeCommand)) {
      void panel.webview.postMessage({
        type: 'commandFailed',
        text: message.text,
        message: 'Use /compact or /rename [name] with an attached Codex session.',
      });
      return;
    }
    switch (message.type) {
      case 'keepOpen':
        await this.openPanel(sessionId, false, undefined, true);
        return;
      case 'openSession':
        await this.open(message.sessionId);
        break;
      case 'ready': {
        this.readyPanels.add(sessionId);
        this.postEditorState(panel);
        void panel.webview.postMessage({ type: 'traceConfig', latencyTrace: LATENCY_TRACE_ENABLED });
        this.postRemoteImageHosts(panel);
        await this.subscribe(sessionId, panel);
        await this.postWorkProjection(sessionId, panel);
        const pending = this.pendingSubagents.get(sessionId);
        if (pending !== undefined) {
          this.pendingSubagents.delete(sessionId);
          void panel.webview.postMessage({ type: 'showSubagent', ...pending });
        }
        const pendingJump = this.pendingJumps.get(sessionId);
        if (pendingJump !== undefined) {
          this.pendingJumps.delete(sessionId);
          void panel.webview.postMessage({
            type: 'jumpTo',
            uuid: pendingJump.uuid,
            cursor: pendingJump.cursor,
          });
        }
        break;
      }
      case 'send':
        await this.send(sessionId, panel, message.text, message.attachments, message.clientMessageId);
        break;
      case 'latencyTrace':
        if (LATENCY_TRACE_ENABLED) this.log(formatLatencyTrace('webview', message.id, message.marks, undefined, message.appendedItemId));
        break;
      case 'sessionCommand':
        await this.runSessionCommand(sessionId, panel, message.command, message.text, renameName);
        break;
      case 'interrupt':
        await this.client
          .call('sessions.interrupt', { sessionId })
          .catch((error) => this.log(`interrupt failed: ${String(error)}`));
        break;
      case 'interruptAndSend':
        await this.interruptAndSend(sessionId, panel, message.text, message.attachments, message.clientMessageId);
        break;
      case 'respondPermission': {
        const params: {
          sessionId: string;
          requestId: string;
          behavior: 'allow' | 'deny';
          updatedInput?: unknown;
          message?: string;
        } = {
          sessionId,
          requestId: message.requestId,
          behavior: message.behavior,
        };
        if (message.updatedInput !== undefined) params.updatedInput = message.updatedInput;
        if (message.message !== undefined) params.message = message.message;
        await this.client
          .call('permissions.respond', params)
          .catch((error) => this.log(`permission respond failed: ${String(error)}`));
        break;
      }
      case 'queryFiles':
        await this.queryFiles(sessionId, panel, message.query);
        break;
      case 'captureSelection':
        this.postSelection(panel);
        break;
      case 'openFile':
        if (isAbsolute(message.path)) await this.openFileOrDirectory(sessionId, message.path, message.line);
        else {
          const root = this.sessionRoots.get(sessionId);
          if (root !== undefined) await this.openFileOrDirectory(sessionId, resolve(root, message.path), message.line);
          else void vscode.window.showWarningMessage('The session directory is not available yet. Retry after the conversation loads.');
        }
        break;
      case 'fetchImage':
        await this.fetchImage(sessionId, panel, message.requestId, message.url);
        break;
      case 'readImage':
        await this.readImage(sessionId, panel, message.requestId, message.path);
        break;
      case 'resolvePaths': {
        const resolved = await resolveProjectPaths(this.sessionRoots.get(sessionId), message.paths).catch(() => undefined);
        if (this.stillOpen(sessionId, panel)) {
          void panel.webview.postMessage(
            resolved === undefined
              ? { type: 'pathsResolved', requestId: message.requestId, unavailable: true }
              : { type: 'pathsResolved', requestId: message.requestId, resolved },
          );
        }
        break;
      }
      case 'openDiff':
        await this.openDiff(sessionId, message.path, message.timestamp);
        break;
      case 'forkFrom':
        await this.forkFrom(sessionId, panel, message.atUuid);
        break;
      case 'loadEarlier':
        await this.loadEarlier(sessionId, panel, message.cursor);
        break;
      case 'loadSubagentTranscript':
        await this.loadSubagentTranscript(sessionId, panel, {
          ...(message.agentId !== undefined ? { agentId: message.agentId } : {}),
          ...(message.toolUseId !== undefined ? { toolUseId: message.toolUseId } : {}),
        });
        break;
      case 'openTaskTranscript':
        await this.openTaskTranscript(sessionId, panel, message.ref);
        break;
      case 'readJobOutput':
        await this.readJobOutput(sessionId, panel, message.jobId);
        break;
      case 'feedJobOutput':
        await this.runDockJobAction(sessionId, panel, `feed:${message.jobId}`, message.jobId, message.targetSessionId, 'feed', undefined, message.expectedProcStart, message.requestId);
        break;
      case 'sampleJobOutput':
        await this.runDockJobAction(sessionId, panel, `sample:${message.jobId}`, message.jobId, message.targetSessionId, 'sample', undefined, message.expectedProcStart, message.requestId);
        break;
      case 'setJobSampling':
        await this.runDockJobAction(sessionId, panel, `sampling:${message.jobId}`, message.jobId, message.targetSessionId, 'sampling', message.mode, message.expectedProcStart, message.requestId);
        break;
      case 'stopJob':
        await this.runDockJobAction(sessionId, panel, `job-stop:${message.jobId}`, message.jobId, sessionId, 'stop', undefined, message.expectedProcStart, message.requestId);
        break;
      case 'stopTaskExact':
        await this.runDockTaskStop(sessionId, panel, message.ref, message.expectedExecutionId, message.requestId);
        break;
      case 'stopTask':
        await this.stopTask(sessionId, panel, message.taskId);
        break;
      case 'setPermissionMode':
        try {
          await this.ensureResumed(sessionId);
          await this.client.call('sessions.setPermissionMode', {
            sessionId,
            mode: message.mode,
          });
          void panel.webview.postMessage({
            type: 'permissionMode',
            mode: message.mode,
          });
        } catch (error) {
          this.log(`set permission mode failed for ${sessionId}: ${String(error)}`);
          void panel.webview.postMessage({
            type: 'permissionModeFailed',
            mode: message.mode,
            message: `Could not set permission mode: ${String(error)}`,
          });
        }
        break;
      case 'getSettings':
        await this.postSettings(sessionId, panel);
        break;
      case 'toggleModelStar': {
        const key = this.shortlistKeys.get(sessionId);
        if (key === undefined || typeof message.modelId !== 'string' || message.modelId === '' || message.modelId.length > MODEL_ID_MAX_LENGTH || typeof message.starred !== 'boolean') break;
        try {
          if (!(await this.shortlistSupported())) break;
          const current = this.shortlistKeys.get(sessionId);
          if (current === undefined || !sameShortlistKey(current, key)) break;
          await this.client.call('models.shortlist.star', { key, modelId: message.modelId, starred: message.starred });
        } catch (error) {
          this.log(`model star failed for ${sessionId}: ${String(error)}`);
        }
        break;
      }
      case 'setModel':
        // A session with no live runner is not resumed just to apply a model
        // pick: the pick is remembered and carried into sessions.resume the
        // next time this session resumes (normally the next send), so the
        // first turn on it runs on the picked model. A session already
        // resumed keeps today's path of switching the live runner directly.
        if (!this.resumed.has(sessionId)) {
          this.pendingModels.set(sessionId, message.model);
          break;
        }
        try {
          await this.client.call('sessions.setModel', {
            sessionId,
            model: message.model,
          });
        } catch (error) {
          // `resumed` is only cleared on daemon reconnect or a NotAttached
          // send failure, so a session whose runner exited on its own (status
          // done) can still read as resumed here. sessions.setModel then
          // fails NotAttached; that is not a real failure to report, it is
          // this same "no live runner" case arriving late — hold the pick
          // and let the next resume carry it, exactly as the branch above.
          if (error instanceof DaemonRpcError && error.code === RpcErrorCodes.NotAttached) {
            this.resumed.delete(sessionId);
            this.pendingModels.set(sessionId, message.model);
            break;
          }
          this.log(`set model failed for ${sessionId}: ${String(error)}`);
          void panel.webview.postMessage({
            type: 'error',
            message: `Could not set model: ${String(error)}`,
          });
        }
        break;
      case 'setProfile': {
        const provider: AgentProvider = this.codexSessions.has(sessionId) ? 'codex' : 'claude';
        try {
          await this.ensureResumed(sessionId);
          const resolved = await this.sessionProfiles?.setProfile?.(
            sessionId,
            message.profileId,
            provider,
            this.sessionRoots.get(sessionId),
          );
          if (resolved === undefined) throw new Error('Provider profile switching is not available.');
          if (!resolved.ok) throw new Error(resolved.error);
          const params: RpcRequestMap['profiles.set']['params'] = { sessionId };
          if (resolved.profile !== undefined) params.profile = resolved.profile;
          if (resolved.profileSecret !== undefined) params.profileSecret = resolved.profileSecret;
          if (resolved.profileFallbacks !== undefined) params.profileFallbacks = resolved.profileFallbacks;
          let session: RpcRequestMap['profiles.set']['result']['session'];
          try {
            ({ session } = await this.client.call('profiles.set', params));
          } catch (setError) {
            // `resumed` can still say yes for a runner the daemon already
            // detached (it errored or exited after this panel resumed it),
            // exactly the case the send path handles below. Resume once and
            // retry this same, known-unsent profile switch.
            if (setError instanceof DaemonRpcError && setError.code === RpcErrorCodes.NotAttached) {
              this.resumed.delete(sessionId);
              await this.ensureResumed(sessionId);
              ({ session } = await this.client.call('profiles.set', params));
            } else {
              throw setError;
            }
          }
          // A successful switch is remembered under the switched-to profile
          // (or cleared, for unprofiled) so a later restart re-resolves that
          // one rather than the profile the session was created with (AC8).
          await this.sessionProfiles?.persistProfile?.(sessionId, message.profileId);
          if (this.stillOpen(sessionId, panel)) {
            await this.postModels(sessionId, panel);
            await this.postProfiles(session, panel);
          } else {
            this.bumpModelCatalogGeneration(sessionId);
          }
        } catch (error) {
          this.log(`set profile failed for ${sessionId}: ${String(error)}`);
          void panel.webview.postMessage({
            type: 'error',
            message: `Could not switch provider profile: ${errorMessage(error)}`,
          });
          // A refusal (SessionNotIdle, an unknown profile, a mid-quota-switch
          // race) never mutates the session, so re-reading its current state
          // and re-posting profiles reverts the composer's optimistic pick
          // back to what is actually running.
          try {
            const sessions = await this.client.call('sessions.list', {});
            const current = sessions.find((candidate) => candidate.sessionId === sessionId);
            if (current !== undefined && this.stillOpen(sessionId, panel)) await this.postProfiles(current, panel);
          } catch (revertError) {
            this.log(`profile revert fetch failed for ${sessionId}: ${String(revertError)}`);
          }
        }
        break;
      }
    }
  }

  /** Resolves true when this call performed a resume, false when already resumed. */
  private async ensureResumed(sessionId: string): Promise<boolean> {
    if (this.resumed.has(sessionId)) return false;
    const launch = await this.sessionProfiles?.resolve(sessionId, this.sessionRoots.get(sessionId));
    const pendingModel = this.pendingModels.get(sessionId);
    const resumeParams: RpcRequestMap['sessions.resume']['params'] = { sessionId, ...launch };
    if (pendingModel !== undefined) resumeParams.model = pendingModel;
    await this.client.call('sessions.resume', resumeParams);
    this.resumed.add(sessionId);
    // Cleared only after the resume succeeds: a failed resume leaves the pick
    // in place so the next attempt still carries it.
    if (pendingModel !== undefined) this.pendingModels.delete(sessionId);
    return true;
  }

  /**
   * True while this panel is still the one open for the session. Every member
   * of a disposed panel throws, so a code path holding a panel across an await
   * asks this before touching it again: the tab can be closed while a daemon
   * round trip is in flight, and onDidDispose drops it from the map.
   */
  private stillOpen(sessionId: string, panel: vscode.WebviewPanel): boolean {
    return this.panels.get(sessionId) === panel;
  }

  private async subscribe(sessionId: string, panel: vscode.WebviewPanel): Promise<void> {
    try {
      const snapshot = await this.client.call('sessions.subscribe', {
        sessionId,
      });
      if (!this.stillOpen(sessionId, panel)) return;
      this.sessionRoots.set(sessionId, snapshot.session.project.rootPath);
      if (snapshot.session.provider === 'codex') this.codexSessions.add(sessionId);
      else this.codexSessions.delete(sessionId);
      if (this.lastFocusedSessionId === sessionId) void vscode.commands.executeCommand('setContext', 'vsagent.codexChat', snapshot.session.provider === 'codex');
      this.setPanelTitle(panel, snapshot.session.title);
      this.latestSessions.set(sessionId, snapshot.session);
      this.scheduleMarkRead(sessionId);
      // Reopening a panel after a pick made while the session was done should
      // still show that pick rather than the last recorded model; see the
      // matching override in routeSessionUpdate.
      const pendingModel = this.pendingModels.get(sessionId);
      const snapshotSession = pendingModel !== undefined ? { ...snapshot.session, model: pendingModel } : snapshot.session;
      const snapshotMessage: {
        type: 'snapshot';
        session: Session;
        items: ChatItem[];
        earlier?: { cursor: string };
        pendingPermissions: { requestId: string; toolName: string; input: unknown }[];
      } = {
        type: 'snapshot',
        session: snapshotSession,
        items: snapshot.items,
        pendingPermissions: snapshot.pendingPermissions,
      };
      if (snapshot.earlier !== undefined) snapshotMessage.earlier = snapshot.earlier;
      void panel.webview.postMessage(snapshotMessage);
      const commands = await this.client.call('commands.list', {
        projectPath: snapshot.session.project.rootPath,
        ...(snapshot.session.provider === undefined ? {} : { provider: snapshot.session.provider }),
      });
      void panel.webview.postMessage({ type: 'commands', commands });
      // Best-effort: the model picker degrades to the current model without it.
      await this.postModels(sessionId, panel);
      await this.postProfiles(snapshot.session, panel);
    } catch (error) {
      this.log(`subscribe failed for ${sessionId}: ${String(error)}`);
      if (!this.stillOpen(sessionId, panel)) return;
      void panel.webview.postMessage({
        type: 'error',
        message: `Could not load session: ${String(error)}`,
      });
    }
  }

  /**
   * Page backward through the transcript and hand the resulting items to the
   * webview. A daemon predating sessions.loadEarlier answers MethodNotFound;
   * that degrades to an empty page with no further cursor. Other failures
   * return the same cursor so the button stays usable for a retry.
   */
  private async loadEarlier(sessionId: string, panel: vscode.WebviewPanel, cursor: string): Promise<void> {
    const post = (items: ChatItem[], earlier?: { cursor: string }): void => {
      const message: {
        type: 'earlier';
        items: ChatItem[];
        earlier?: { cursor: string };
      } = {
        type: 'earlier',
        items,
      };
      if (earlier !== undefined) message.earlier = earlier;
      void panel.webview.postMessage(message);
    };
    try {
      const result = await this.client.call('sessions.loadEarlier', {
        sessionId,
        cursor,
      });
      post(result.items, result.earlier);
    } catch (error) {
      if (error instanceof DaemonRpcError && error.code === RpcErrorCodes.MethodNotFound) {
        this.log(`loadEarlier unsupported by this daemon (restart it to pick up new code)`);
        post([]);
        return;
      }
      this.log(`loadEarlier failed for ${sessionId}: ${String(error)}`);
      post([], { cursor });
    }
  }

  /**
   * Read a subagent's sidecar transcript for the row that asked for it. The
   * agentId doubles as the live task id, so a running task row and a finished
   * subagent card ask the same way — but roughly a third of sidecars carry no
   * metadata file, and those rows have no agentId to ask with. They send the
   * toolUseId of the Agent call instead, which the daemon resolves through the
   * agentId named in that call's result text. Read-only, so it deliberately
   * does not resume the session: a sidecar is on disk whether or not a runner
   * is up.
   */
  private async loadSubagentTranscript(
    sessionId: string,
    panel: vscode.WebviewPanel,
    ref: { agentId?: string; toolUseId?: string },
  ): Promise<void> {
    const label = ref.agentId ?? ref.toolUseId ?? '(nothing)';
    try {
      const result = await this.client.call('sessions.subagentTranscript', {
        sessionId,
        ...ref,
      });
      const message: {
        type: 'subagentTranscript';
        agentId: string;
        toolUseId?: string;
        items: ChatItem[];
        summary: ChainSummary;
      } = {
        type: 'subagentTranscript',
        // The daemon answers with the agentId it resolved, which is the one the
        // asking row may not have had.
        agentId: result.agentId,
        items: result.items,
        summary: result.summary,
      };
      // Echo the id the row asked under so it finds its own answer.
      const toolUseId = result.toolUseId ?? ref.toolUseId;
      if (toolUseId !== undefined) message.toolUseId = toolUseId;
      void panel.webview.postMessage(message);
    } catch (error) {
      this.log(`subagent transcript failed for ${sessionId}/${label}: ${String(error)}`);
      const failure: {
        type: 'subagentTranscriptError';
        agentId?: string;
        toolUseId?: string;
        message: string;
      } = {
        type: 'subagentTranscriptError',
        message: subagentTranscriptFailureMessage(error),
      };
      if (ref.agentId !== undefined) failure.agentId = ref.agentId;
      if (ref.toolUseId !== undefined) failure.toolUseId = ref.toolUseId;
      void panel.webview.postMessage(failure);
    }
  }

  /** Resolve only a canonical task route; the task itself remains provider-owned and read-only. */
  private async openTaskTranscript(sessionId: string, panel: vscode.WebviewPanel, ref: TaskRef): Promise<void> {
    if (ref.rootSessionId !== sessionId) return;
    try {
      const result = await this.client.call('tasks.resolveTranscript', { ref });
      if (result.target.provider === 'claude') {
        await this.openSubagent(result.target.sessionId, { label: result.node.summary.label, agentId: result.target.agentId });
      } else {
        await this.open(result.target.sessionId);
      }
    } catch (error) {
      this.log(`task transcript route failed for ${sessionId}/${ref.taskKey}: ${String(error)}`);
      if (this.stillOpen(sessionId, panel)) void panel.webview.postMessage({ type: 'error', message: `Could not open task transcript: ${errorMessage(error)}` });
    }
  }

  /** Fetches an allow-listed https image for the webview, checking the current setting rather than the webview's list. */
  private async fetchImage(sessionId: string, panel: vscode.WebviewPanel, requestId: string, url: string): Promise<void> {
    const result = await fetchRemoteImageAsDataUri(url, { hosts: readRemoteImageHosts(this.log), isCancelled: () => !this.stillOpen(sessionId, panel) });
    if (this.stillOpen(sessionId, panel)) void panel.webview.postMessage({ type: 'imageResult', requestId, ...result });
  }

  /** Resolves a Markdown image path like openFile does and answers with a data: URI or a reason. */
  private async readImage(sessionId: string, panel: vscode.WebviewPanel, requestId: string, path: string): Promise<void> {
    const root = this.sessionRoots.get(sessionId);
    let result: Awaited<ReturnType<typeof readImageAsDataUri>>;
    if (isNetworkPath(path)) result = { ok: false, reason: 'network paths are not loaded' };
    else if (isAbsolute(path)) result = await readImageAsDataUri(path);
    else if (root === undefined) result = { ok: false, reason: 'the session directory is not available yet' };
    else result = await readImageAsDataUri(resolve(root, path));
    if (this.stillOpen(sessionId, panel)) void panel.webview.postMessage({ type: 'imageResult', requestId, ...result });
  }

  /** Output is scoped and generation-fenced; it deliberately never calls jobs.ackOutput. */
  private async readJobOutput(sessionId: string, panel: vscode.WebviewPanel, jobId: string): Promise<void> {
    const key = `${sessionId}\u0000${jobId}`;
    const generation = (this.jobOutputGeneration.get(key) ?? 0) + 1;
    this.jobOutputGeneration.set(key, generation);
    try {
      // Revalidate instead of trusting a stale projection-membership set: a
      // removal or reader reroute can happen while its snapshot is in flight.
      const current = await this.client.call('jobs.get', { jobId });
      const belongsToRoot = current.job.provenance.sessionId === sessionId || current.job.sampling.targetSessionId === sessionId;
      if (!belongsToRoot) throw new Error('This job is no longer available in this session.');
      const result = await this.client.call('jobs.readOutput', { jobId, before: current.job.output.endCursor, maxBytes: 32 * 1024, maxLines: 200 });
      if (this.stillOpen(sessionId, panel) && this.jobOutputGeneration.get(key) === generation) void panel.webview.postMessage({ type: 'jobOutput', jobId, chunks: result.chunks, truncated: result.truncated, hasMore: result.hasMore, end: result.end });
    } catch (error) {
      this.log(`job output read failed for ${sessionId}/${jobId}: ${String(error)}`);
      if (this.stillOpen(sessionId, panel) && this.jobOutputGeneration.get(key) === generation) void panel.webview.postMessage({ type: 'jobOutputError', jobId, message: `Could not read job output: ${errorMessage(error)}` });
    }
  }

  /** Dock mutations always re-read the target; row facts are advisory and may be stale. */
  private async runDockJobAction(
    sessionId: string, panel: vscode.WebviewPanel, key: string, jobId: string, targetSessionId: string,
    action: 'feed' | 'sample' | 'sampling' | 'stop', mode: 'off' | 'manual' | undefined, expectedProcStart: string | undefined, requestId: string,
  ): Promise<void> {
    const actionKey = `${sessionId}\u0000${key}`;
    if (this.dockActionKeys.has(actionKey)) {
      if (this.stillOpen(sessionId, panel)) void panel.webview.postMessage({ type: 'backgroundWorkActionResult', key, requestId, message: `Could not ${action} job: This action is already in progress.` });
      return;
    }
    this.dockActionKeys.add(actionKey);
    try {
      const generation = this.workProjectionGeneration.get(sessionId);
      if (!this.workProjectionResourceReady(sessionId, generation, 'jobs')) throw new Error('Reconnecting — job status may be stale.');
      if (targetSessionId !== sessionId) throw new Error('This action must target the current session.');
      const { job } = await this.client.call('jobs.get', { jobId });
      if (!this.workProjectionResourceReady(sessionId, generation, 'jobs')) throw new Error('Reconnecting — job status may be stale.');
      const belongsToRoot = job.provenance.sessionId === sessionId || job.sampling.targetSessionId === sessionId;
      if (!belongsToRoot) throw new Error('This job is no longer available in this session.');
      if (job.stale !== undefined) throw new Error('This job is stale; refresh before retrying.');
      if (job.process?.procStart !== expectedProcStart) throw new Error('This job process has changed; refresh before retrying.');
      if (action === 'feed') {
        const result = await this.client.call('jobs.feedToSession', { jobId, sessionId });
        if (!result.accepted) throw new Error('The job output was not accepted for delivery.');
      } else if (action === 'sample') {
        const result = await this.client.call('jobs.sample', { jobId, targetSessionId: sessionId });
        if (!result.accepted) throw new Error('The job sample was not accepted for delivery.');
      } else if (action === 'sampling') {
        if (mode === undefined) throw new Error('Sampling mode is unavailable.');
        await this.client.call('jobs.setSampling', { jobId, mode, targetSessionId: sessionId });
      } else {
        if (job.ownership !== 'managed' || !job.control.canStop || job.process?.procStart === undefined || expectedProcStart === undefined) throw new Error('Stop is unavailable because this process is not a verified managed job.');
        const result = await this.client.call('jobs.stop', { jobId, expectedProcStart });
        if (!result.accepted) throw new Error('The stop request was not accepted.');
      }
      // Never apply returned job objects: an unrevisioned response cannot safely
      // supersede shared projection facts or clear unread optimistically.
      this.refreshWorkProjection(sessionId, panel);
      if (this.stillOpen(sessionId, panel)) void panel.webview.postMessage({ type: 'backgroundWorkActionResult', key, requestId });
    } catch (error) {
      this.log(`dock ${action} failed for ${sessionId}/${jobId}: ${String(error)}`);
      const cursorConflict = error instanceof DaemonRpcError && error.code === RpcErrorCodes.JobCursorConflict;
      if (cursorConflict) this.refreshWorkProjection(sessionId, panel);
      if (this.stillOpen(sessionId, panel)) void panel.webview.postMessage({ type: 'backgroundWorkActionResult', key, requestId, message: cursorConflict ? `Could not ${action} job: Output changed while delivering. Refreshed; retry.` : `Could not ${action} job: ${errorMessage(error)}` });
    } finally {
      this.dockActionKeys.delete(actionKey);
    }
  }

  private async runDockTaskStop(sessionId: string, panel: vscode.WebviewPanel, ref: TaskRef, expectedExecutionId: string, requestId: string): Promise<void> {
    const key = `task-stop:${ref.rootSessionId}\u0000${ref.taskKey}`;
    const actionKey = `${sessionId}\u0000${key}`;
    if (this.dockActionKeys.has(actionKey)) {
      if (this.stillOpen(sessionId, panel)) void panel.webview.postMessage({ type: 'backgroundWorkActionResult', key, requestId, message: 'Could not stop task: This action is already in progress.' });
      return;
    }
    this.dockActionKeys.add(actionKey);
    try {
      const generation = this.workProjectionGeneration.get(sessionId);
      if (!this.workProjectionResourceReady(sessionId, generation, 'tasks')) throw new Error('Reconnecting — task status may be stale.');
      if (ref.rootSessionId !== sessionId) throw new Error('This task is no longer available in this session.');
      const { node } = await this.client.call('tasks.get', { ref });
      if (!this.workProjectionResourceReady(sessionId, generation, 'tasks')) throw new Error('Reconnecting — task status may be stale.');
      if (expectedExecutionId === undefined || node.ref.rootSessionId !== ref.rootSessionId || node.ref.taskKey !== ref.taskKey || !node.control.canStop || node.control.stopScope !== 'task' || node.executionId === undefined || node.executionId !== expectedExecutionId) throw new Error('Stop is unavailable because the provider cannot verify this task’s exact scope.');
      const result = await this.client.call('tasks.stop', { ref, expectedExecutionId });
      if (!result.accepted) throw new Error('The stop request was not accepted.');
      this.refreshWorkProjection(sessionId, panel);
      if (this.stillOpen(sessionId, panel)) void panel.webview.postMessage({ type: 'backgroundWorkActionResult', key, requestId });
    } catch (error) {
      this.log(`dock task stop failed for ${sessionId}/${ref.taskKey}: ${String(error)}`);
      if (this.stillOpen(sessionId, panel)) void panel.webview.postMessage({ type: 'backgroundWorkActionResult', key, requestId, message: `Could not stop task: ${errorMessage(error)}` });
    } finally {
      this.dockActionKeys.delete(actionKey);
    }
  }

  /** The generation fence makes old resource facts unusable after any refresh starts. */
  private workProjectionResourceReady(sessionId: string, generation: number | undefined, resource: 'tasks' | 'jobs'): boolean {
    return generation !== undefined && this.workProjectionGeneration.get(sessionId) === generation && this.workProjectionResources.get(sessionId)?.[resource] === true;
  }

  /**
   * Stop one delegated task, leaving the rest of the turn running. Success is
   * silent: the substrate settles the task asynchronously and the session
   * update carrying its stopped state is what the row reacts to. Only a
   * refusal is posted back, because that is the case where the row would
   * otherwise sit on a disabled Cancel waiting for a change that never comes.
   */
  private async stopTask(sessionId: string, panel: vscode.WebviewPanel, taskId: string): Promise<void> {
    try {
      await this.client.call('sessions.stopTask', { sessionId, taskId });
    } catch (error) {
      this.log(`stop task failed for ${sessionId}/${taskId}: ${String(error)}`);
      void panel.webview.postMessage({
        type: 'taskStopFailed',
        taskId,
        message: stopTaskFailureMessage(error),
      });
    }
  }

  /**
   * Send one user turn, with whatever the composer attached to it.
   *
   * The daemon validates attachments before any runner sees them and refuses
   * the whole turn on the first bad one, so a failure here means nothing was
   * sent and the composer still owns the text. Its per-index wording is
   * carried back untouched. On success the turn's token estimate is posted
   * when the daemon returned one, which it does only when attachments rode
   * along.
   */
  private async send(
    sessionId: string,
    panel: vscode.WebviewPanel,
    text: string,
    attachments?: readonly Attachment[],
    clientMessageId?: string,
  ): Promise<void> {
    const trace = LATENCY_TRACE_ENABLED && clientMessageId !== undefined;
    const marks: Record<string, number> = {};
    if (trace) marks['E1'] = Date.now();
    const params: {
      sessionId: string;
      text: string;
      attachments?: Attachment[];
      clientMessageId?: string;
    } = {
      sessionId,
      text,
    };
    if (clientMessageId !== undefined) params.clientMessageId = clientMessageId;
    if (attachments !== undefined && attachments.length > 0) {
      params.attachments = [...attachments];
    }
    const postAttachedTokens = (result: RpcRequestMap['sessions.send']['result']): void => {
      if (result.attachedTokens !== undefined) {
        void panel.webview.postMessage({
          type: 'attachedTokens',
          tokens: result.attachedTokens.tokens,
          partial: result.attachedTokens.partial,
        });
      }
    };
    try {
      const didResume = await this.ensureResumed(sessionId);
      if (trace) {
        marks['E2'] = Date.now();
        marks['E2resumed'] = didResume ? 1 : 0;
      }
      const result = await this.client.call('sessions.send', params);
      if (trace) {
        marks['E3'] = Date.now();
        this.log(formatLatencyTrace('extension', clientMessageId, marks, 'ok'));
      }
      postAttachedTokens(result);
      return;
    } catch (firstError) {
      if (trace) marks['E3'] = Date.now();
      // NotAttached is the daemon's guarantee that this turn never reached a
      // runner. It can happen after the panel remembered a now-dead runner.
      // Resume once and retry only this known-unsent case: other failures may
      // be ambiguous and must never risk sending a second turn.
      if (firstError instanceof DaemonRpcError && firstError.code === RpcErrorCodes.NotAttached) {
        this.resumed.delete(sessionId);
        try {
          await this.ensureResumed(sessionId);
          const result = await this.client.call('sessions.send', params);
          if (trace) {
            marks['E3'] = Date.now();
            this.log(formatLatencyTrace('extension', clientMessageId, marks, 'retried'));
          }
          postAttachedTokens(result);
          return;
        } catch (retryError) {
          if (trace) {
            marks['E3'] = Date.now();
            this.log(formatLatencyTrace('extension', clientMessageId, marks, 'failed'));
          }
          this.resumed.delete(sessionId);
          this.log(`send retry failed for ${sessionId}: ${String(retryError)}`);
          void panel.webview.postMessage({
            type: 'sendFailed',
            message: sendFailureMessage(retryError),
          });
          return;
        }
      }
      if (trace) this.log(formatLatencyTrace('extension', clientMessageId, marks, 'failed'));
      this.resumed.delete(sessionId);
      this.log(`send failed for ${sessionId}: ${String(firstError)}`);
      void panel.webview.postMessage({
        type: 'sendFailed',
        message: sendFailureMessage(firstError),
      });
    }
  }

  /** Invoke a native command without resuming or sending an ordinary turn. */
  private async runSessionCommand(
    sessionId: string,
    panel: vscode.WebviewPanel,
    command: 'compact' | 'rename',
    text: string,
    name: string | undefined,
  ): Promise<void> {
    try {
      const params = command === 'rename'
        ? name === undefined
          ? { sessionId, command }
          : { sessionId, command, name }
        : { sessionId, command };
      if (command === 'rename' && name === undefined) {
        // A nameless rename asks the model to infer a title. It is a single
        // bounded operation, but inference over a long conversation can
        // legitimately exceed the ordinary interactive RPC deadline.
        await this.client.call('sessions.command', params, 120_000);
      } else {
        await this.client.call('sessions.command', params);
      }
      void panel.webview.postMessage({ type: 'commandAccepted' });
    } catch (error) {
      this.log(`session command failed for ${sessionId}/${command}: ${String(error)}`);
      void panel.webview.postMessage({
        type: 'commandFailed',
        text,
        message: `Could not run /${command}: ${errorMessage(error)}`,
      });
    }
  }

  private async interruptAndSend(
    sessionId: string,
    panel: vscode.WebviewPanel,
    text: string,
    attachments?: readonly Attachment[],
    clientMessageId?: string,
  ): Promise<void> {
    const trace = LATENCY_TRACE_ENABLED && clientMessageId !== undefined;
    const marks: Record<string, number> = {};
    if (trace) marks['E1'] = Date.now();
    const params: { sessionId: string; text: string; attachments?: Attachment[]; clientMessageId?: string } = { sessionId, text };
    if (clientMessageId !== undefined) params.clientMessageId = clientMessageId;
    if (attachments !== undefined && attachments.length > 0) params.attachments = [...attachments];
    try {
      const result = await this.client.call('sessions.interruptAndSend', params);
      if (trace) {
        marks['E3'] = Date.now();
        this.log(formatLatencyTrace('extension', clientMessageId, marks, 'ok'));
      }
      if (result.attachedTokens !== undefined) {
        void panel.webview.postMessage({ type: 'attachedTokens', tokens: result.attachedTokens.tokens, partial: result.attachedTokens.partial });
      }
      void panel.webview.postMessage({ type: 'interruptAndSendAccepted' });
    } catch (error) {
      if (trace) {
        marks['E3'] = Date.now();
        this.log(formatLatencyTrace('extension', clientMessageId, marks, 'failed'));
      }
      this.log(`interrupt and send failed for ${sessionId}: ${String(error)}`);
      void panel.webview.postMessage({ type: 'sendFailed', message: sendFailureMessage(error) });
    }
  }

  /**
   * Branch this session at a transcript message. The daemon writes the forked
   * transcript and broadcasts session.updated, which populates the sessions
   * tree; here the fork just opens in its own panel, leaving the source
   * session untouched.
   */
  private async forkFrom(sessionId: string, panel: vscode.WebviewPanel, atUuid: string): Promise<void> {
    try {
      const { session } = await this.client.call('sessions.fork', {
        sessionId,
        atUuid,
      });
      // A failed profile copy must not kill the fork itself; the new session
      // stays usable, just launched from local CLI authentication.
      try {
        await this.sessionProfiles?.copy?.(sessionId, session.sessionId);
      } catch (copyError) {
        this.log(`profile copy failed for fork ${session.sessionId}: ${String(copyError)}`);
        void vscode.window.showWarningMessage(
          `vsagent: could not carry the provider profile onto the forked session. It will use local CLI authentication.`,
        );
      }
      await this.open(session.sessionId);
    } catch (error) {
      this.log(`fork failed for ${sessionId} at ${atUuid}: ${String(error)}`);
      void panel.webview.postMessage({
        type: 'error',
        message: `Could not fork session: ${errorMessage(error)}`,
      });
    }
  }

  /**
   * Answer the @-mention picker's file query.
   *
   * The daemon searches, not the workspace: matches have to come from the
   * session's own working directory — a worktree, another repo, later a
   * remote host — and the VS Code file-search API can only see the folder
   * this window has open. Paths come back relative to that cwd, which is the
   * form the inserted mention has to take for the agent to resolve it.
   */
  private async queryFiles(sessionId: string, panel: vscode.WebviewPanel, query: string): Promise<void> {
    try {
      const result = await this.client.call('files.search', {
        sessionId,
        query,
      });
      void panel.webview.postMessage({
        type: 'fileSuggestions',
        query,
        files: result.files,
        truncated: result.truncated,
        limit: result.limit,
      });
    } catch (error) {
      const notice =
        error instanceof DaemonRpcError && error.code === RpcErrorCodes.MethodNotFound
          ? OUTDATED_DAEMON_FILE_SEARCH_MESSAGE
          : `Could not search the session's files: ${errorMessage(error)}`;
      this.log(`file query failed for ${sessionId}: ${String(error)}`);
      void panel.webview.postMessage({
        type: 'fileSuggestions',
        query,
        files: [],
        truncated: false,
        limit: FILE_SEARCH_LIMIT,
        notice,
      });
    }
  }

  /**
   * Capture the active editor's selection as a text attachment.
   *
   * An empty selection captures the whole file: a cursor sitting in a document
   * with nothing selected means the file itself, and refusing would leave the
   * user with nothing to do but select all by hand. The answer says which
   * happened so the chip can be labelled honestly.
   *
   * Only the primary selection is taken. VS Code allows several at once, but a
   * multi-cursor capture would have to invent an order and a set of separators
   * for the text, and the label could no longer name one line range.
   */
  /** Tell one panel whether a capture would find an editor. */
  private postEditorState(panel: vscode.WebviewPanel): void {
    void panel.webview.postMessage({
      type: 'editorState',
      hasEditor: this.editors.hasEditor(),
    });
  }

  /** Same, for every open panel, when the active editor or a document changed. */
  private broadcastEditorState(): void {
    for (const panel of this.panels.values()) this.postEditorState(panel);
  }

  captureSelection(): SelectionCapture {
    const editor = this.editors.current();
    if (editor === undefined) return selectionAttachment(undefined);
    const { document, selection } = editor;
    const wholeFile = selection.isEmpty;
    const text = wholeFile ? document.getText() : document.getText(selection);
    const lines = wholeFile
      ? { startLine: 1, endLine: document.lineCount }
      : selectionLines(selection.start.line, selection.end.line, selection.end.character);
    const range: CapturedRange = {
      text,
      startLine: lines.startLine,
      endLine: lines.endLine,
      label: this.documentLabel(document),
      wholeFile,
    };
    return selectionAttachment(range);
  }

  /**
   * How the attachment names the document.
   *
   * A file inside the workspace is named by its workspace-relative path. An
   * untitled buffer or a non-file scheme has no such path — asRelativePath
   * hands those back unchanged, which for an untitled document is the URI's
   * path (its editor tab name) and for anything else could be an absolute one,
   * so those fall back to the last path segment. The text is self-contained
   * either way, so an unsaved buffer is still worth attaching; only its name
   * is less precise.
   */
  private documentLabel(document: vscode.TextDocument): string {
    if (document.uri.scheme === 'file') {
      const multiRoot = (vscode.workspace.workspaceFolders ?? []).length > 1;
      return vscode.workspace.asRelativePath(document.uri, multiRoot);
    }
    return basename(document.uri.path) || document.uri.toString();
  }

  /** Answer a composer's captureSelection with the attachment or the reason there is none. */
  private postSelection(panel: vscode.WebviewPanel): void {
    const capture = this.captureSelection();
    if (capture.ok) {
      void panel.webview.postMessage({
        type: 'selectionAttachment',
        attachment: capture.attachment,
        wholeFile: capture.wholeFile,
      });
      return;
    }
    void panel.webview.postMessage({
      type: 'selectionAttachmentError',
      message: capture.message,
    });
  }

  /**
   * Attach the editor's selection to the chat the user last had focused, for
   * the command palette and editor context menu. The panel is revealed without
   * taking focus, so the editor keeps it and a second selection can follow.
   */
  attachSelectionToChat(): void {
    const sessionId = this.lastFocusedSessionId;
    const panel = sessionId === undefined ? undefined : this.panels.get(sessionId);
    if (panel === undefined) {
      void vscode.window.showWarningMessage(NO_CHAT_PANEL_MESSAGE);
      return;
    }
    if (sessionId !== undefined && this.codexSessions.has(sessionId)) {
      void vscode.window.showInformationMessage('Selection attachments apply to Claude sessions only.');
      return;
    }
    const capture = this.captureSelection();
    if (!capture.ok) {
      void vscode.window.showWarningMessage(capture.message);
      return;
    }
    panel.reveal(panel.viewColumn, true);
    void panel.webview.postMessage({
      type: 'selectionAttachment',
      attachment: capture.attachment,
      wholeFile: capture.wholeFile,
    });
  }

  private async openDiff(sessionId: string, path: string, timestamp: string | undefined): Promise<void> {
    try {
      const opened = await openFileHistoryDiff(this.client, sessionId, path, timestamp);
      if (!opened) {
        // No backups for this file (history pruned, or the edit never ran);
        // fall back to just opening the file.
        await this.openFile(path);
      }
    } catch (error) {
      this.log(`open diff failed for ${path}: ${String(error)}`);
      await this.openFile(path);
    }
  }

  /** Opens a file, or shows a quick-pick of a directory's entries when the target is a directory. */
  private async openFileOrDirectory(sessionId: string, path: string, line?: number): Promise<void> {
    const root = this.sessionRoots.get(sessionId);
    if (root !== undefined && (await isDirectory(path))) {
      await pickFromDirectory(path, { root, openFile: (file) => this.openFile(file) });
      return;
    }
    await this.openFile(path, line);
  }

  private async openFile(path: string, line?: number): Promise<void> {
    try {
      if (line === undefined) {
        await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(path), { preview: true });
        return;
      }
      const doc = await vscode.workspace.openTextDocument(path);
      const editor = await vscode.window.showTextDocument(doc, {
        preview: true,
      });
      const position = new vscode.Position(Math.max(0, line - 1), 0);
      editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
      editor.selection = new vscode.Selection(position, position);
    } catch (error) {
      void vscode.window.showWarningMessage(`Could not open ${path}: ${String(error)}`);
    }
  }

  /** Posts the current validated setting; the webview uses it only to decide which images to request. */
  private postRemoteImageHosts(panel: vscode.WebviewPanel | undefined): void {
    if (panel === undefined) return;
    void panel.webview.postMessage({ type: 'remoteImageHosts', hosts: readRemoteImageHosts(this.log) });
  }

  private html(webview: vscode.Webview): string {
    return webviewHtml(webview, this.context, 'main');
  }

  private closeReason(): 'shutdown' | 'closed' {
    return this.disposingAll ? 'shutdown' : 'closed';
  }

  disposeAll(): void {
    this.disposingAll = true;
    this.editorProvider.dispose();
    for (const panel of this.panels.values()) panel.dispose();
    this.panels.clear();
    this.tabCloseSubscription.dispose();
    this.windowStateSubscription.dispose();
    for (const timer of this.markReadTimers.values()) clearTimeout(timer);
    this.markReadTimers.clear();
    this.imageHostsSubscription.dispose();
    this.editorStateSubscription.dispose();
    this.editors.dispose();
  }
}
