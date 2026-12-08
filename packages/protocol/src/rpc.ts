// JSON-RPC 2.0 surface between clients (VS Code extension, future web) and the daemon.
// Requests flow client -> daemon; notifications flow daemon -> client (see events.ts).

import type { Attachment, CodexNativeInput, TurnTokenEstimate } from './attachments.js';
import type { ModelCatalogEntry, ModelPricing, ModelUnavailable, ProviderProfile } from './providers.js';
import type {
  AgentProvider,
  ChainSummary,
  ChatItem,
  ModelShortlist,
  ModelShortlistKey,
  CopilotInferenceStatus,
  CopilotInferenceTokenSource,
  DaemonStatus,
  DetachedJob,
  DetachedJobKind,
  DetachedJobOutputChunk,
  DetachedJobState,
  FileSuggestion,
  PermissionRequestPayload,
  PermissionResponse,
  ProjectRef,
  SearchHit,
  Session,
  TaskNode,
  TaskRef,
  TaskTranscriptResolution,
} from './types.js';

export type CatalogDiscoverySource = 'live' | 'cached' | 'stale' | 'fallback';
export type CatalogDiscoveryError = 'auth' | 'timeout' | 'unsupported' | 'unavailable';

/**
 * One entry in an ordered provider-profile fallback list: the profile plus
 * the secret to launch it with. Shaped exactly like sessions.create's own
 * `profile`/`profileSecret` pair so a client builds a fallback entry the same
 * way it builds the primary one.
 */
export interface ProfileFallbackParam {
  profile: ProviderProfile;
  profileSecret?: string;
}

export interface RpcRequestMap {
  'daemon.status': { params: Record<string, never>; result: DaemonStatus };
  /**
   * Ask the daemon to exit. Refused with DaemonBusy when any runner is
   * mid-turn (starting, running, or waiting on a permission decision) unless
   * `force` is set. With `whenIdle` the daemon stays up and retires as soon as
   * it has no connections and no mid-turn runner, which lets a client hand a
   * stale build off without interrupting live work. `whenIdle` takes
   * precedence over `force` when both are passed: the request only arms
   * retirement and never shuts the daemon down immediately, so `force` is
   * ignored in that case.
   */
  'daemon.shutdown': {
    params: { force?: boolean; whenIdle?: boolean };
    result: { ok: true };
  };
  'projects.list': { params: Record<string, never>; result: ProjectRef[] };
  'sessions.list': { params: { projectPath?: string }; result: Session[] };
  /**
   * Mark sessions read (the watermark moves to now) or unread (kept unread
   * until the next read). Republishes session.updated for each session whose
   * read state changed.
   */
  'sessions.markRead': {
    params: { sessionIds: string[]; read: boolean };
    result: { ok: true };
  };
  /**
   * Subscribe to a session's chat stream. Returns a snapshot of the most recent
   * items plus a cursor; subsequent changes arrive as chat.* notifications.
   * `earlier` is present when the snapshot was a tail window of a large
   * transcript; page backward with sessions.loadEarlier using its cursor.
   */
  'sessions.subscribe': {
    params: { sessionId: string; tail?: number };
    result: {
      items: ChatItem[];
      cursor: string;
      session: Session;
      earlier?: { cursor: string };
      /**
       * The daemon's authoritative pending-permission set for this session at
       * subscribe time. A fresh subscriber replaces whatever it had rather than
       * appending to it, so a permission.resolved notification missed while
       * disconnected cannot leave a stale card behind.
       */
      pendingPermissions: PermissionRequestPayload[];
    };
  };
  /**
   * Page backward through a large transcript. `cursor` is a byte offset (as a
   * string) into the transcript file: the start of the window most recently
   * returned. The result's items end just before that offset, with the window
   * start snapped forward to a turn boundary; an absent `earlier` means the
   * beginning of the transcript was reached.
   */
  'sessions.loadEarlier': {
    params: { sessionId: string; cursor: string; lines?: number };
    result: { items: ChatItem[]; earlier?: { cursor: string } };
  };
  'sessions.unsubscribe': { params: { sessionId: string }; result: { ok: true } };
  /**
   * Attach a runner to an existing session so it can accept messages.
   *
   * The profile params mirror sessions.create, and for the same reason: the
   * daemon never persists a credential, so a session that ran under a profile
   * comes back under one only if the client supplies it again. Resuming
   * without them runs on whatever auth the local CLI already has — for a
   * previously profiled session that is a silent endpoint change, so a client
   * that launched with a profile should resume with it too.
   */
  'sessions.resume': {
    params: {
      sessionId: string;
      profile?: ProviderProfile;
      profileSecret?: string;
      /**
       * Ordered profiles to fall back to, each with its own secret, when the
       * primary `profile` fails on quota grounds. Mirrors sessions.create's
       * field for the same reason: the daemon never persists a fallback
       * secret, so a session resumed without them runs without a fallback
       * chain, even if one drove it before this daemon restarted.
       */
      profileFallbacks?: ProfileFallbackParam[];
      /** Cwd-scoped session variables, resolved by the client. */
      env?: Record<string, string>;
      /**
       * Start the resumed runner on this model instead of the one the
       * session was last recorded with. This is how a model picked while the
       * session had no live runner (status done) takes effect: the client
       * stores the pick and passes it here on the next resume, normally
       * triggered by the next send, rather than resuming immediately just to
       * apply it.
       */
      model?: string;
    };
    result: { ok: true };
  };
  /**
   * Start a brand-new session: attaches a live runner immediately; the
   * transcript appears on disk after the first send.
   */
  'sessions.create': {
    params: {
      cwd: string;
      /** Agent runtime to use. Omitted for compatibility and defaults to Claude. */
      provider?: AgentProvider;
      /** Create a fresh git worktree under <repo>/.claude/worktrees and run the session there. */
      worktree?: boolean;
      model?: string;
      /**
       * A PERMISSION_MODES value. Typed as a string because it crosses the
       * wire from clients this build does not compile; the daemon rejects
       * anything outside the set with InvalidParams.
       */
      permissionMode?: string;
      /**
       * Provider profile to launch the session under: the endpoint, credential
       * reference, and model catalog travel as one record, so the daemon needs
       * no store of its own and a user-defined profile crosses the wire the
       * same way a shipped preset does. Absent means today's behaviour: the
       * session runs on whatever auth the local CLI already has.
       */
      profile?: ProviderProfile;
      /**
       * The profile's API key, read out of the client's SecretStorage. Never
       * persisted or logged by the daemon; absent falls back to the ambient
       * variable the profile names.
       */
      profileSecret?: string;
      /**
       * Ordered profiles to fall back to, each with its own secret, when the
       * primary `profile` fails on quota grounds — an HTTP 429 or a
       * substrate-reported rate/billing error, never a message-text match.
       * Tried in order, one attempt per entry, no backoff: the daemon skips
       * an entry whose catalog cannot serve an equivalent for both the
       * primary and subagent model designations (by canonical name; see
       * translateModelId), and gives up with one clear error once every
       * entry has been tried. Every secret here lives in daemon memory for
       * the life of the run only — never persisted, never echoed back in any
       * RPC response or session record.
       */
      profileFallbacks?: ProfileFallbackParam[];
      /** Cwd-scoped session variables, resolved by the client. */
      env?: Record<string, string>;
    };
    result: { session: Session };
  };
  /**
   * Branch a session into a new one. The fork is a copy of the source
   * transcript with fresh message uuids, written into the same project
   * directory; atUuid keeps everything up to and including that message
   * (omitted copies the whole transcript). The fork starts unattached: the
   * first send resumes it like any other cold session.
   */
  'sessions.fork': {
    params: { sessionId: string; atUuid?: string };
    result: { session: Session };
  };
  /**
   * Send a user turn. `text` alone is the whole message, which is what every
   * client sent before attachments existed and still the shape a client that
   * has nothing to attach should use.
   *
   * With `attachments`, the turn becomes a content-block array: the prose
   * first, then the attachments in the order given. Order is fixed by the
   * daemon so the transcript on disk, the model's view, and the client's echo
   * cannot drift apart. An empty array is treated as no attachments.
   *
   * Rejected with InvalidParams before anything reaches the SDK when an
   * attachment is unsupported, malformed, or over the size ceilings in
   * attachments.ts — the failure modes upstream are silent (a bad payload
   * comes back as model prose, an unknown block type as an assistant message
   * reading "API Error: 400" under a successful result), so a clear error
   * here is the only one a client can act on.
   *
   * `attachedTokens` estimates what the attachments added to the turn, and is
   * present only when attachments were. It is an estimate in every case: no
   * API response or transcript record attributes tokens to a single block.
   */
  'sessions.send': {
    params: {
      sessionId: string;
      text: string;
      attachments?: Attachment[];
      nativeInputs?: CodexNativeInput[];
      /** Client-chosen correlation id for the turn; used by latency tracing. */
      clientMessageId?: string;
    };
    result: { ok: true; attachedTokens?: TurnTokenEstimate };
  };
  /** Execute a provider-native session command without encoding it as model input. */
  'sessions.command': {
    params:
      | { sessionId: string; command: 'compact' }
      | { sessionId: string; command: 'rename'; name?: string };
    result: { ok: true };
  };
  'sessions.interrupt': { params: { sessionId: string }; result: { ok: true } };
  /** Stop the active turn, then deliver this turn after its yield is observed. */
  'sessions.interruptAndSend': {
    params: { sessionId: string; text: string; attachments?: Attachment[]; clientMessageId?: string };
    result: { ok: true; attachedTokens?: TurnTokenEstimate };
  };
  /**
   * Stop one delegated task without interrupting the turn. `taskId` is a
   * `Session.tasks[].taskId` — the substrate's own handle, which exists only
   * while the runner that minted it is alive. NotAttached without a runner;
   * TaskNotFound when the daemon has no live task under that id, which
   * includes a task that already settled.
   *
   * Returning means the substrate accepted the stop, not that the task is
   * already gone: it settles asynchronously, and the session.updated carrying
   * its 'stopped' state follows. A stop that could not be attempted is an
   * error rather than a `stopped: false`, so a client never has to tell the
   * two apart by reading a boolean.
   */
  'sessions.stopTask': {
    params: { sessionId: string; taskId: string };
    result: { stopped: true };
  };
  /**
   * Page the additive recursive task projection for one root session. This is
   * feature-detected through daemon.status.capabilities.taskTree; direct
   * `Session.tasks` remains the compatibility path when it is absent.
   */
  'tasks.list': {
    params: { rootSessionId: string; cursor?: string; limit?: number };
    result: {
      nodes: TaskNode[];
      snapshotRevision: string;
      nextCursor?: string;
      discoveryComplete: boolean;
    };
  };
  'tasks.get': { params: { ref: TaskRef }; result: { node: TaskNode } };
  /**
   * Resolve a task to a provider-backed read route and a bounded breadcrumb.
   * This neither reads a transcript nor implies child resume/control authority.
   */
  'tasks.resolveTranscript': {
    params: { ref: TaskRef; lineageCursor?: string; lineageLimit?: number };
    result: TaskTranscriptResolution;
  };
  /** Acceptance means the provider accepted the request, not that it completed. */
  'tasks.stop': {
    params: { ref: TaskRef; expectedExecutionId?: string };
    result: { accepted: true; node: TaskNode };
  };
  /**
   * Start a managed process job. `env` is launch-only input and is never
   * returned by DetachedJob or any other public response/event.
   */
  'jobs.spawn': {
    params: {
      kind: Extract<DetachedJobKind, 'shell' | 'watcher'>;
      label?: string;
      command: { executable: string; args?: string[]; shell?: boolean };
      cwd: string;
      env?: Record<string, string>;
      provenance?: { sessionId?: string; turnId?: string; task?: TaskRef };
      /** Request one terminal completion delivery to provenance.sessionId. */
      deliverOnExit?: boolean;
    };
    result: { job: DetachedJob };
  };
  'jobs.list': {
    params: { states?: DetachedJobState[]; sessionId?: string; includeTerminal?: boolean };
    result: { jobs: DetachedJob[]; snapshotRevision: string };
  };
  'jobs.get': { params: { jobId: string }; result: { job: DetachedJob } };
  'jobs.readOutput': {
    params: { jobId: string; after?: string; before?: string; maxBytes?: number; maxLines?: number };
    result: {
      jobId: string;
      chunks: DetachedJobOutputChunk[];
      start: string;
      end: string;
      hasMore: boolean;
      truncated: boolean;
    };
  };
  'jobs.ackOutput': {
    params: {
      jobId: string;
      reader: { kind: 'agent'; sessionId: string };
      through: string;
      expectedPrevious?: string;
    };
    result: { job: DetachedJob };
  };
  'jobs.stop': {
    params: { jobId: string; force?: boolean; expectedProcStart?: string };
    result: { accepted: true; job: DetachedJob };
  };
  'jobs.adopt': {
    params: {
      pid: number;
      procStart?: string;
      label?: string;
      logPath?: string;
      provenance?: { sessionId?: string; turnId?: string; task?: TaskRef };
    };
    result: { job: DetachedJob };
  };
  /** `periodic` is rejected unless detachedJobs.periodicSampling is explicitly true. */
  'jobs.setSampling': {
    params: {
      jobId: string;
      mode: 'off' | 'manual' | 'periodic';
      targetSessionId?: string;
      intervalMs?: number;
    };
    result: { job: DetachedJob };
  };
  /** Manual-only delivery while periodic sampling is gated. */
  'jobs.sample': {
    params: { jobId: string; targetSessionId?: string; instruction?: string; through?: string };
    result: { accepted: true; deliveredThrough: string; queued: boolean; job: DetachedJob };
  };
  'jobs.feedToSession': {
    params: {
      jobId: string;
      sessionId: string;
      after?: string;
      through?: string;
      instruction?: string;
      ack?: boolean;
    };
    result: { accepted: true; deliveredThrough: string; queued: boolean; job: DetachedJob };
  };
  /**
   * Read a subagent's sidecar transcript. Sidecars live beside the session at
   * <project>/<sessionId>/subagents/agent-<agentId>.jsonl and are addressed
   * by that agentId — which is also the live task id, so a running task row
   * and a finished transcript row open the same way.
   *
   * Read-only by construction, not by policy: sidecar records carry the
   * PARENT session's sessionId, so there is no id to resume and no session to
   * open. Pass `toolUseId` instead of `agentId` to address the sidecar by the
   * Agent tool call that spawned it; when both are given, `agentId` wins.
   */
  'sessions.subagentTranscript': {
    params: { sessionId: string; agentId?: string; toolUseId?: string };
    result: {
      agentId: string;
      toolUseId?: string;
      agentType?: string;
      description?: string;
      model?: string;
      items: ChatItem[];
      summary: ChainSummary;
    };
  };
  /**
   * Change the live runner's permission mode. `mode` must be one of
   * PERMISSION_MODES; an unsupported value is refused with InvalidParams
   * rather than handed to the SDK. String-typed for the same reason as
   * sessions.create's permissionMode: the wire carries values from clients
   * built against other versions of this package.
   */
  'sessions.setPermissionMode': {
    params: { sessionId: string; mode: string };
    result: { ok: true };
  };
  /** Change the live runner's model for subsequent turns. NotAttached without a runner. */
  'sessions.setModel': {
    params: { sessionId: string; model: string };
    result: { ok: true };
  };
  /**
   * Move a live session onto a different provider profile, or to no profile
   * at all (absent `profile`, meaning the CLI's own auth). Unlike
   * `sessions.setModel`, this cannot apply to the current runner: base URL
   * and credential are process environment, so the runner is stopped and a
   * new one attached under the target profile, keeping the conversation.
   *
   * Refused with SessionNotIdle — not queued — unless the runner is idle,
   * and refused the same way while a quota fallback switch for this session
   * is already in flight: a manual switch that arrived mid-quota-switch is
   * dropped rather than stacked behind it.
   *
   * `profile`/`profileSecret`/`profileFallbacks` mirror sessions.create's own
   * fields for the same reason: the daemon never persists a credential, so
   * this resupplies one every call. On success the fallback chain becomes
   * `[profile, ...profileFallbacks minus profile]` in the order given;
   * absent `profile` clears any chain the session had. The switch is
   * recorded in the returned session's `profileHistory` with `kind: 'manual'`,
   * distinguishing it from an automatic quota fallback.
   */
  'profiles.set': {
    params: {
      sessionId: string;
      profile?: ProviderProfile;
      profileSecret?: string;
      profileFallbacks?: ProfileFallbackParam[];
    };
    result: { session: Session };
  };
  /**
   * Models available for selection. Served by the session's runner when
   * attached, otherwise any attached runner, otherwise a daemon-lifetime
   * cache; never throws for a missing runner — the list is just empty.
   * Explicit provider/refresh requests use the unprofiled CLI catalog without
   * starting a conversation, and include source/error. sessionId cannot be
   * combined with provider or refresh. Omitted params retain Claude behavior.
   */
  'models.list': {
    params: { sessionId?: string; provider?: AgentProvider; refresh?: boolean };
    result: { models: { value: string; displayName: string; description?: string; contextLength?: number; pricing?: ModelPricing; unavailable?: ModelUnavailable }[]; source?: CatalogDiscoverySource; error?: CatalogDiscoveryError };
  };
  /**
   * Sets or clears the GitHub credential for Copilot inference. Source `vscode`:
   * `token` sets it, `clear` removes it. Source `gh`: `token` is not allowed;
   * the daemon runs the gh CLI itself (`clear` removes the token). The token is
   * held in daemon memory only and never echoed. MethodNotFound while the
   * daemon's feature flag is off.
   */
  'copilotInference.setCredential': {
    params: { source: CopilotInferenceTokenSource; token?: string; login?: string; clear?: boolean };
    result: { status: CopilotInferenceStatus };
  };
  /** Starred and recent model IDs for a profile or provider; empty arrays when unknown. */
  'models.shortlist.get': {
    params: { key: ModelShortlistKey };
    result: ModelShortlist;
  };
  /** Idempotently star or unstar a model ID. InvalidParams for a blank ID, bad key, or exceeding MODEL_SHORTLIST_STAR_LIMIT. */
  'models.shortlist.star': {
    params: { key: ModelShortlistKey; modelId: string; starred: boolean };
    result: ModelShortlist;
  };
  /** Discover a profile catalog without starting a conversational session. */
  'models.discover': {
    params: { profile: ProviderProfile; credential?: string; refresh?: boolean };
    result: { catalog: readonly ModelCatalogEntry[]; source: CatalogDiscoverySource; error?: CatalogDiscoveryError };
  };
  /**
   * Read-only view of the settings a session's runner resolves at start: the
   * on-disk settings chain (user/project/local files plus the managed policy
   * tier) curated to the keys worth inspecting, each with the source tier and
   * settings file that supplied it. List-valued permission keys concatenate
   * across tiers, so those appear once per contributing tier. `overrides` are
   * the attached runner's in-memory start-option facts, if any; they do not
   * survive a daemon restart. Values are read from disk at call time — a
   * running turn may have loaded older values.
   */
  'sessions.permissionProfiles': {
    params: { sessionId: string; cursor?: string };
    result: { data: { id: string; description: string | null; allowed: boolean }[]; nextCursor: string | null };
  };
  'sessions.settings': {
    params: { sessionId: string };
    result: {
      cwd: string;
      applicable?: boolean;
      reason?: string;
      entries: {
        key: string;
        value: unknown;
        source: 'user' | 'project' | 'local' | 'managed' | 'flag';
        path?: string;
      }[];
      overrides: { model?: string; permissionMode?: string };
    };
  };
  'permissions.respond': { params: PermissionResponse; result: { ok: true } };
  /**
   * Pre-edit backups CC kept for a file in this session
   * (~/.claude/file-history), newest last. mtime is the backup write time.
   */
  'fileHistory.versions': {
    params: { sessionId: string; filePath: string };
    result: { versions: { version: number; mtime: string }[] };
  };
  'fileHistory.read': {
    params: { sessionId: string; filePath: string; version: number };
    result: { content: string };
  };
  /**
   * Managed worktrees of the repo containing repoPath (only those under
   * <repoRoot>/.claude/worktrees). sessionIds lists known sessions whose cwd
   * lies inside each worktree. prunable marks worktrees whose directory is
   * gone (git flags them prunable); those always report dirty: false.
   */
  'worktrees.list': {
    params: { repoPath: string };
    result: {
      worktrees: {
        name: string;
        path: string;
        branch: string;
        head: string;
        dirty: boolean;
        prunable: boolean;
        sessionIds: string[];
      }[];
    };
  };
  /**
   * Remove a managed worktree (git worktree remove). Refuses with WorktreeDirty
   * unless force. deleteBranch also drops its worktree-* branch via -d only;
   * an unmerged branch fails with BranchNotMerged even under force.
   */
  'worktrees.remove': {
    params: { repoPath: string; worktreePath: string; force?: boolean; deleteBranch?: boolean };
    result: { removed: true };
  };
  /**
   * Merge a worktree branch into the main checkout at the repo root. Refuses
   * with RepoDirty when the main checkout has uncommitted changes; on conflict
   * the merge is aborted and MergeConflict lists the conflicting files.
   */
  'worktrees.merge': {
    params: { repoPath: string; branch: string };
    result: { merged: true; commit: string };
  };
  /**
   * Recent prompts across all projects, from ~/.claude/history.jsonl (read
   * tail-only within a byte budget). Newest first, deduplicated by sessionId
   * keeping the newest entry; entries without a sessionId are skipped.
   * timestamp is an ISO-8601 string.
   */
  'history.list': {
    params: { limit?: number; project?: string };
    result: {
      entries: { display: string; timestamp: string; project: string; sessionId: string }[];
    };
  };
  /** Slash commands available for a project (built-ins + user + project commands/skills). */
  'commands.list': {
    params: { projectPath?: string; provider?: AgentProvider };
    result: { name: string; description?: string; source: string }[];
  };
  /**
   * Files under a session's working directory matching a mention query, for
   * the composer's @-picker.
   *
   * The daemon answers because it is the side that can read the session's own
   * cwd: a worktree session, a session in a repo the client never opened, and
   * later a session on a remote host all have a workdir the client's editor
   * cannot see. `relative` paths are relative to that cwd, which is what an
   * inserted mention has to be for the agent to resolve it.
   *
   * `query` is sent raw, as the picker's token: a leading '@' and backslashes
   * are normalized daemon-side so a client cannot normalize differently.
   * `truncated` means matches were dropped — either more than `limit` matched
   * or the walk hit its own ceiling — so a picker can say the list is partial.
   *
   * Directories git and package managers own (.git, node_modules and the like)
   * are skipped; .gitignore is not read, so an ignored build directory can
   * still appear.
   */
  'files.search': {
    params: { sessionId: string; query: string; limit?: number };
    result: { files: FileSuggestion[]; truncated: boolean; limit: number };
  };
  /**
   * Full-text search across transcripts in the store. Request/response rather
   * than a stream: a warm scan measures well under a second, so caps plus an
   * internal time budget beat a notification protocol.
   *
   * `stats` is measured, never estimated. A caller can say "247 hits, first 200
   * shown, 793 of 793 files scanned" and have every number in that sentence be
   * true, which is the whole reason the field exists.
   *
   * A newer search on the same connection supersedes an in-flight one: the
   * older request rejects with SearchSuperseded rather than returning results
   * for a query the user has already moved past.
   */
  'sessions.search': {
    params: {
      query: string;
      scope?: { projectPath?: string; sessionIds?: string[]; since?: string };
      fields?: {
        toolOutputs?: boolean;
        thinking?: boolean;
        toolInputs?: boolean;
        subagents?: boolean;
      };
      /** Total hits returned. Default SEARCH_MAX_HITS. */
      maxHits?: number;
      /** Hits kept per session. Default SEARCH_MAX_HITS_PER_SESSION. */
      maxHitsPerSession?: number;
    };
    result: {
      /** Sorted by score, highest first. */
      hits: SearchHit[];
      warnings?: string[];
      stats: { filesScanned: number; filesTotal: number; elapsedMs: number; truncated: boolean };
    };
  };
}

export type RpcMethod = keyof RpcRequestMap;

export interface JsonRpcRequest<M extends RpcMethod = RpcMethod> {
  jsonrpc: '2.0';
  id: number | string;
  method: M;
  params: RpcRequestMap[M]['params'];
}

export interface JsonRpcSuccess<M extends RpcMethod = RpcMethod> {
  jsonrpc: '2.0';
  id: number | string;
  result: RpcRequestMap[M]['result'];
}

export interface JsonRpcErrorObject {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcError {
  jsonrpc: '2.0';
  id: number | string | null;
  error: JsonRpcErrorObject;
}

export type JsonRpcResponse = JsonRpcSuccess | JsonRpcError;

export const RpcErrorCodes = {
  ParseError: -32700,
  InvalidRequest: -32600,
  MethodNotFound: -32601,
  InvalidParams: -32602,
  InternalError: -32603,
  // Application errors
  SessionNotFound: -32000,
  SessionBusyElsewhere: -32001, // an external live process owns this session
  NotAttached: -32002, // send/interrupt on a session with no runner
  AuthRequired: -32003,
  WorktreeDirty: -32004, // worktree has uncommitted changes; pass force to remove anyway
  RepoDirty: -32005, // main checkout has uncommitted changes; merge refused
  MergeConflict: -32006, // merge aborted; message lists the conflicting files
  BranchNotMerged: -32007, // branch delete (-d) refused; the branch has unmerged commits
  DaemonBusy: -32008, // shutdown refused; a runner is mid-turn. Pass force or whenIdle
  TaskNotFound: -32009, // no live task under that id, or no sidecar transcript for it
  SearchSuperseded: -32010, // a newer sessions.search on this connection replaced this one
  TaskSnapshotExpired: -32011, // tasks.list cursor is no longer bound to a retained snapshot
  TaskNotControllable: -32012, // task exists but its provider exposes no current stop handle
  TaskIdentityMismatch: -32013, // expected execution no longer matches the canonical task
  JobNotFound: -32014, // unknown or expired detached job id
  JobNotControllable: -32015, // observed job or unavailable control capability
  JobIdentityMismatch: -32016, // PID process-start identity no longer matches
  JobStateConflict: -32017, // operation is invalid for the current job lifecycle
  JobCursorInvalid: -32018, // cursor is malformed, stale, foreign, or beyond output
  JobCursorConflict: -32019, // compare-and-set output watermark moved concurrently
  JobOutputUnavailable: -32020, // adopted output path is unsafe/unavailable or the store cannot read it
  JobLimitExceeded: -32021, // job, command, output/read, environment, or sampling ceiling exceeded
  SamplingTargetUnavailable: -32022, // target session cannot accept a durable visible delivery
  SessionNotIdle: -32023, // profiles.set refused: the runner is not idle, or a quota switch is in flight
} as const;
