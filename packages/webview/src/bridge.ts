// Typed postMessage bridge between the webview and the extension host.

import type {
  Attachment,
  ChainSummary,
  ChatItem,
  DetachedJob,
  DetachedJobOutputChunk,
  Session,
  TaskNode,
  TaskRef,
  TextAttachment,
} from '@sessionplane/protocol';

export interface CommandInfo {
  name: string;
  description?: string;
  source: string;
}

export interface FileSuggestion {
  /** Absolute path, for opening the file. */
  path: string;
  /**
   * Path relative to the session's own working directory, which is where the
   * daemon searched. A session running in a worktree or another repo offers
   * paths from there rather than from the folder this window has open, so an
   * inserted mention is one the agent can resolve.
   */
  relative: string;
  /** Final path segment, so the picker can show the name apart from its directory. */
  name: string;
}

/**
 * The last file-suggestion answer, kept whole rather than reduced to a list:
 * the query it answers decides whether it is still current, and the truncation
 * and notice decide what the picker says beneath the rows.
 */
export interface FileSuggestionState {
  query: string;
  files: FileSuggestion[];
  truncated: boolean;
  limit: number;
  notice?: string | undefined;
}

export interface ModelChoice {
  value: string;
  displayName: string;
  description?: string;
  /** Context window in tokens, only when the provider reports it. */
  contextLength?: number;
  /** Token prices in USD per million tokens, only when the provider reports both. */
  pricing?: import('@sessionplane/protocol').ModelPricing;
  /** Set when the model is listed but cannot be chosen; shown greyed out with the reason. */
  unavailable?: import('@sessionplane/protocol').ModelUnavailable;
}

/**
 * One row of the composer's provider-profile picker: the profiles serving the
 * session's own agent, plus an unprofiled (CLI-auth) row with `id: null`. The
 * host filters by agent; the webview shows whatever it is sent.
 */
export interface ComposerProfileOption {
  /** `null` marks the CLI-auth row — no profile, no stored credential. */
  id: string | null;
  label: string;
  /** The model the switch would run on, shown so the choice is visible before the click. */
  detail?: string;
  /** Set when the option cannot be chosen right now (e.g. missing credential); disables the row. */
  unavailableReason?: string;
}

/** One curated row of the resolved settings chain, with the tier that supplied it. */
export interface SettingsEntry {
  key: string;
  value: unknown;
  source: 'user' | 'project' | 'local' | 'managed' | 'flag';
  /** Settings file the value came from, when it came from a file. */
  path?: string;
}

/** Start-option facts held by the attached runner; lost on daemon restart. */
export interface SettingsOverrides {
  /**
   * Model and permission facts restored from the session record or an attached
   * runner. They are read-only here and may outlive the runner that reported
   * them, so callers must not describe them as in-memory-only overrides.
   */
  model?: string;
  permissionMode?: string;
}

/** Typed facts shared by the future dock and composer; neither fetches its own copy. */
export type WorkProjectionAvailability = 'loading' | 'ready' | 'stale' | 'unsupported' | 'error';
export type WorkProjectionEvent =
  | { type: 'taskUpdated'; node: TaskNode; revision: string }
  | { type: 'taskRemoved'; ref: TaskRef; revision: string }
  | { type: 'jobUpdated'; job: DetachedJob; revision: string }
  | { type: 'jobRemoved'; jobId: string; revision: string };

/** Host -> webview. */
export type HostMessage =
  /**
   * `earlier` present means the snapshot is a tail window; page back with
   * loadEarlier. `pendingPermissions` is the daemon's authoritative pending set
   * at subscribe time; the webview replaces its own list with it rather than
   * appending, so a permission.resolved notification missed while disconnected
   * cannot leave a stale card behind.
   */
  | {
      type: 'snapshot';
      session: Session;
      items: ChatItem[];
      earlier?: { cursor: string };
      pendingPermissions?: { requestId: string; toolName: string; input: unknown }[];
    }
  /** A backward page: prepend items; absent `earlier` means the beginning was reached. */
  | { type: 'earlier'; items: ChatItem[]; earlier?: { cursor: string } }
  /** Host-side configuration the webview cannot read from the environment. */
  | { type: 'traceConfig'; latencyTrace: boolean }
  /** The user's validated remote image host allowlist; replaces the previous list. */
  | { type: 'remoteImageHosts'; hosts: string[] }
  | { type: 'append'; item: ChatItem }
  | { type: 'replace'; item: ChatItem }
  | { type: 'session'; session: Session }
  | { type: 'delta'; channel: 'text' | 'thinking'; textDelta: string }
  | { type: 'permission'; requestId: string; toolName: string; input: unknown }
  | { type: 'permissionResolved'; requestId: string }
  | { type: 'commands'; commands: CommandInfo[] }
  | { type: 'models'; models: ModelChoice[] }
  /** Starred and recent model IDs for the session's profile; absent when the daemon lacks support. */
  | { type: 'modelShortlist'; key: import('@sessionplane/protocol').ModelShortlistKey; shortlist: import('@sessionplane/protocol').ModelShortlist }
  /**
   * The provider profiles serving this session's agent, plus an unprofiled
   * row, with `currentProfileId` naming the one the session is attached under
   * (`null` for unprofiled). Sent alongside `models` on session load and again
   * whenever the set or the current profile changes.
   */
  | { type: 'profiles'; profiles: ComposerProfileOption[]; currentProfileId: string | null }
  /**
   * Answer to one queryFiles, echoing the query it answers so a reply that
   * arrives after the user typed on can be discarded rather than repopulating
   * the picker with matches for a token that is no longer there.
   *
   * `truncated` means matches were dropped, so `files` is a window and not the
   * whole set. `notice` is present only when there are no results for a reason
   * worth saying out loud (no folder open, the search failed).
   */
  | {
      type: 'fileSuggestions';
      query: string;
      files: FileSuggestion[];
      truncated: boolean;
      limit: number;
      notice?: string;
    }
  /**
   * The editor selection, captured as a text attachment ready to send.
   * `wholeFile` means the selection was empty and the whole file was taken.
   *
   * Arrives both as the answer to captureSelection and unsolicited, from the
   * attach-selection command and the editor context menu, so it is handled
   * wherever it lands rather than as one half of a round trip.
   */
  | { type: 'selectionAttachment'; attachment: TextAttachment; wholeFile: boolean }
  /** Nothing could be captured; the message says why and is shown as written. */
  | { type: 'selectionAttachmentError'; message: string }
  /**
   * Whether the host has an editor a selection could be captured from. Sent on
   * ready and whenever the answer changes, so the capture control can be
   * disabled rather than offered and then refused.
   */
  | { type: 'editorState'; hasEditor: boolean }
  /**
   * The daemon's token estimate for the attachments that rode along with the
   * turn just sent. An estimate in every case; `partial` means at least one
   * attachment could not be estimated, making the number a floor.
   */
  | { type: 'attachedTokens'; tokens: number; partial: boolean }
  /**
   * Answer to resolvePaths: candidate to absolute path, only for existing project files.
   * `unavailable` means the host could not check, so no candidate should be treated as missing.
   */
  | { type: 'pathsResolved'; requestId: string; resolved?: Record<string, string>; unavailable?: true }
  | { type: 'sendFailed'; message: string }
  | { type: 'imageResult'; requestId: string; ok: true; dataUri: string }
  | { type: 'imageResult'; requestId: string; ok: false; reason: string }
  /** The native command reached the daemon; status events own its lifecycle. */
  | { type: 'commandAccepted' }
  /** A native session command was refused before it changed session state. */
  | { type: 'commandFailed'; text: string; message: string }
  | { type: 'interruptAndSendAccepted' }
  | { type: 'permissionMode'; mode: string }
  | { type: 'permissionModeFailed'; mode: string; message: string }
  | {
      type: 'settings';
      cwd: string;
      /** False when this provider has no Claude settings chain to inspect. */
      applicable?: boolean;
      /** Provider-specific explanation when settings inspection is unavailable. */
      reason?: string;
      entries: SettingsEntry[];
      overrides: SettingsOverrides;
    }
  /** getSettings failed; the panel should show this instead of staying on the loading placeholder. */
  | { type: 'settingsError'; message: string }
  | {
      type: 'workProjectionSnapshot';
      tasks: TaskNode[];
      taskRevision?: string;
      discoveryComplete: boolean;
      jobs: DetachedJob[];
      jobRevision?: string;
      taskTree: WorkProjectionAvailability;
      detachedJobs: WorkProjectionAvailability;
    }
  | { type: 'workProjectionEvent'; event: WorkProjectionEvent }
  | { type: 'workProjectionDisconnected' }
  | { type: 'workProjectionSequenceGap' }
  /** A bounded, read-only output view. Fetching it never advances an agent watermark. */
  | { type: 'jobOutput'; jobId: string; chunks: DetachedJobOutputChunk[]; truncated: boolean; hasMore: boolean; end: string }
  | { type: 'jobOutputError'; jobId: string; message: string }
  /** Completion or refusal of one dock action. Projection events/snapshots remain the only state update. */
  | { type: 'backgroundWorkActionResult'; key: string; requestId: string; message?: string }
  /**
   * A subagent's sidecar transcript, answering loadSubagentTranscript. Both
   * identifiers come back when they are known — a request addressed by
   * toolUseId learns its agentId only here, and the row that asked may hold
   * only the other one.
   */
  | {
      type: 'subagentTranscript';
      agentId: string;
      toolUseId?: string;
      items: ChatItem[];
      summary: ChainSummary;
    }
  /**
   * The sidecar read failed; the row that asked for it shows this. Echoes the
   * identifiers the request carried, since a failed read resolves neither.
   */
  | { type: 'subagentTranscriptError'; agentId?: string; toolUseId?: string; message: string }
  /**
   * Show one subagent read-only, asked for from outside the transcript — a
   * sidebar task row whose run is over and has no live handle behind it. The
   * label is the row's own title, so the view can name the run while the
   * sidecar is still loading; either identifier addresses the sidecar.
   */
  | { type: 'showSubagent'; label: string; agentId?: string; toolUseId?: string }
  /**
   * A stopTask the daemon refused. The row re-arms its Cancel and explains,
   * rather than leaving a disabled button that will never settle.
   */
  | { type: 'taskStopFailed'; taskId: string; message: string }
  /**
   * Scroll to and mark one transcript record, from a search hit's uuid/cursor
   * (B43 increment 4). The panel resolves it against whatever is already
   * loaded and pages backward with the existing loadEarlier round trip when
   * it is not — the same mechanism the "Load earlier messages" button drives,
   * just automated. `cursor` is the record's own byte offset, carried along
   * for a future precise-jump upgrade; the current search does not need it,
   * since it walks the loaded window's own cursor chain instead.
   */
  | { type: 'jumpTo'; uuid: string; cursor: string }
  | { type: 'error'; message: string };

/** Webview -> host. */
export type ViewMessage =
  | { type: 'keepOpen' }
  | { type: 'openSession'; sessionId: string }
  | { type: 'ready' }
  /**
   * One user turn. `attachments` is omitted for a text-only turn, which is
   * exactly the send this bridge carried before attachments existed. The
   * daemon validates every attachment before a runner sees it and refuses the
   * whole turn on the first bad one, so nothing here is pre-screened: what the
   * user attached is what goes, and the refusal comes back per index.
   */
  | { type: 'send'; text: string; attachments?: Attachment[]; clientMessageId?: string }
  /** A native command, deliberately distinct from an ordinary user turn. */
  | { type: 'sessionCommand'; command: 'compact' | 'rename'; text: string }
  | { type: 'interrupt' }
  | { type: 'interruptAndSend'; text: string; attachments?: Attachment[]; clientMessageId?: string }
  /** Webview-hop latency marks for one message; sent only when tracing is enabled. */
  | { type: 'latencyTrace'; id: string; marks: Record<string, number>; appendedItemId?: string }
  | {
      type: 'respondPermission';
      requestId: string;
      behavior: 'allow' | 'deny';
      /** For allow: tool input to run with (e.g. AskUserQuestion answers filled in). */
      updatedInput?: unknown;
      message?: string;
    }
  /**
   * Ask for file matches for a mention token. The token is sent raw: a leading
   * '@', backslashes and surrounding whitespace are normalized on the host
   * side, so normalizing here as well would only make the two disagree.
   */
  | { type: 'queryFiles'; query: string }
  /** Ask the host for the active editor's selection as a text attachment. */
  | { type: 'captureSelection' }
  | { type: 'openFile'; path: string; line?: number }
  /** Ask the host to read a Markdown image; answered with an 'imageResult' carrying the same requestId. */
  | { type: 'readImage'; requestId: string; path: string }
  /** Ask the host to fetch an allow-listed https image; answered with an 'imageResult' like readImage. */
  | { type: 'fetchImage'; requestId: string; url: string }
  /** Ask the host which candidate paths (no :line suffix; absolute or session-cwd relative) are project files. */
  | { type: 'resolvePaths'; requestId: string; paths: string[] }
  | { type: 'openDiff'; path: string; toolUseId: string; timestamp?: string }
  | { type: 'setPermissionMode'; mode: string }
  | { type: 'setModel'; model: string }
  /** Star or unstar a model; the host answers with a fresh `modelShortlist`. */
  | { type: 'toggleModelStar'; modelId: string; starred: boolean }
  /**
   * Switch the session to a different provider profile (`null` for
   * unprofiled/CLI-auth). Unlike setModel this stops and reattaches the
   * runner, so the host only accepts it while the session is idle.
   */
  | { type: 'setProfile'; profileId: string | null }
  /** Read the session's resolved settings chain; answered with a 'settings' message. */
  | { type: 'getSettings' }
  /** Branch the session at this transcript message uuid (inclusive). */
  | { type: 'forkFrom'; atUuid: string }
  /** Fetch the page of transcript items before this byte-offset cursor. */
  | { type: 'loadEarlier'; cursor: string }
  /**
   * Read a subagent's sidecar transcript, addressed by the agentId that is
   * also its live task id, by the toolUseId of the Agent call that spawned
   * it, or by both. About a third of subagents have no sidecar metadata and
   * so no agentId in the transcript; the daemon reaches those through the
   * agentId named in the Agent call's result text. Read-only: a sidecar
   * carries the parent session's id, so there is no session behind it to open.
   */
  | { type: 'loadSubagentTranscript'; agentId?: string; toolUseId?: string }
  /** Resolve and open the provider's existing read-only task transcript route. */
  | { type: 'openTaskTranscript'; ref: TaskRef }
  /** Read a bounded job-output page without acknowledging it for any agent. */
  | { type: 'readJobOutput'; jobId: string }
  | { type: 'feedJobOutput'; jobId: string; targetSessionId: string; expectedProcStart?: string; requestId: string }
  | { type: 'sampleJobOutput'; jobId: string; targetSessionId: string; expectedProcStart?: string; requestId: string }
  | { type: 'setJobSampling'; jobId: string; mode: 'off' | 'manual'; targetSessionId: string; expectedProcStart?: string; requestId: string }
  | { type: 'stopJob'; jobId: string; expectedProcStart: string; requestId: string }
  | { type: 'stopTaskExact'; ref: TaskRef; expectedExecutionId: string; requestId: string }
  /** Stop one delegated task, leaving the rest of the turn running. */
  | { type: 'stopTask'; taskId: string };

interface VsCodeApi {
  postMessage(message: ViewMessage): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

let api: VsCodeApi | undefined;

export function vscodeApi(): VsCodeApi {
  if (api === undefined) {
    api =
      typeof acquireVsCodeApi === 'function'
        ? acquireVsCodeApi()
        : { postMessage: (m) => console.log('postMessage', m) }; // dev harness in a plain browser
  }
  return api;
}

export function onHostMessage(handler: (message: HostMessage) => void): () => void {
  const listener = (event: MessageEvent): void => {
    handler(event.data as HostMessage);
  };
  window.addEventListener('message', listener);
  return () => window.removeEventListener('message', listener);
}
