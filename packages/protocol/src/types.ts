// Core domain types shared by daemon, extension, and webview.
// This package must stay free of Node and VS Code imports.

export interface ProjectRef {
  /** Real absolute path of the project root (never the mangled ~/.claude dir name). */
  rootPath: string;
  /** Display name, usually the basename of rootPath. */
  name: string;
}

/** The agent runtime that owns a session. */
export type AgentProvider = 'claude' | 'codex';

/** Catalog size above which the composer picker opens on the shortlist. */
export const MODEL_PICKER_SHORTLIST_THRESHOLD = 25;
/** Most recent model IDs kept per shortlist key. */
export const MODEL_PICKER_RECENTS_LIMIT = 5;
/** Sanity cap on starred model IDs per shortlist key. */
export const MODEL_SHORTLIST_STAR_LIMIT = 200;

/** Scope of a model shortlist: a provider profile, or a provider's unprofiled CLI auth. */
export type ModelShortlistKey = { profileId: string } | { provider: AgentProvider };

export interface ModelShortlist {
  /** In the order starred, deduped. */
  starred: string[];
  /** Most recent first, deduped, capped at MODEL_PICKER_RECENTS_LIMIT. */
  recents: string[];
}

export type SessionStatus =
  | 'running' // a turn is in flight
  | 'needs-input' // permission request pending or agent asked a question
  | 'idle' // live process waiting for a prompt
  | 'done' // no live process; conversation ended normally
  | 'error' // job failed, crash detected, or auth required
  | 'unknown';

/** Who owns the live process for this session, if any. */
export type SessionOrigin = 'sessionplane' | 'external';

export type SessionLiveness =
  | 'attached' // we host an SDK runner for it
  | 'observed' // a process outside our daemon is running it
  | 'cold'; // no live process

export interface TokenUsageBreakdown {
  totalTokens: number;
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
}

export interface ContextUsage {
  usedTokens: number;
  maxTokens?: number;
  total?: TokenUsageBreakdown;
  last?: TokenUsageBreakdown;
}

/**
 * Aggregate edit footprint of a session, summed over the edits it made.
 * Absent when nothing is known; zeroed only when the session provably made
 * no edits.
 */
export interface SessionDiffStat {
  added: number;
  removed: number;
  files: number;
}

/**
 * One-line subtitle describing what the session is doing or last did. The
 * daemon owns the wording so every client renders the same sentence.
 */
export interface SessionActivity {
  summary: string;
  /**
   * Coarse source of the summary, so clients can style or filter without
   * re-parsing the text.
   */
  kind: 'running' | 'needs-input' | 'result' | 'idle';
}

export interface Session {
  sessionId: string;
  /**
   * Agent runtime that owns this session. Absent records are from daemons
   * predating provider support and must be treated as Claude sessions.
   */
  provider?: AgentProvider;
  project: ProjectRef;
  title: string;
  status: SessionStatus;
  /**
   * Why the session's last run under this daemon failed, in the substrate's
   * own words (the SDK transport error, the Codex turn failure message). Set
   * when a driver reports an error status and cleared when the session is
   * driven again, so it outlasts the status itself: an error detaches the
   * runner that reported it, and from then on the status derived from disk is
   * 'unknown' while the reason is still the thing the user needs to read.
   * Absent means nothing failed under our watch, and a client can render it
   * whenever it is present rather than checking the status alongside it.
   */
  statusDetail?: string;
  origin?: SessionOrigin;
  liveness: SessionLiveness;
  model?: string;
  /**
   * Best-effort current permission mode: runner state when attached, the last
   * transcript marker or user-envelope value when cold. Usually one of
   * PERMISSION_MODES, but stays a plain string because a transcript written
   * by another Claude Code version can name a mode this build does not know.
   */
  permissionMode?: string;
  gitBranch?: string;
  worktreePath?: string;
  /**
   * Root of the git repository the session belongs to. For sessions living in
   * a managed worktree this is the parent repo root (not the worktree path).
   */
  repoRootPath?: string;
  /** ISO timestamp of last transcript activity. */
  lastActivityAt: string;
  /**
   * Whether the session has produced attention-worthy activity the user has
   * not yet seen. Computed by the daemon on every published session; absent
   * means an older daemon, and clients should render nothing rather than guess.
   */
  unread?: boolean;
  contextUsage?: ContextUsage;
  /** Best-effort fork lineage. */
  parentSessionId?: string;
  /** The question or need blocking the session, when status is needs-input. */
  needs?: string;
  /** Third-line activity subtitle for session rows. */
  activity?: SessionActivity;
  /** Aggregate edit footprint, when it could be computed. */
  diffStat?: SessionDiffStat;
  /**
   * Number of human-initiated turns in the transcript: typed prompts and
   * slash-command invocations alike, since both are the person driving.
   * Exact or absent — reported only when the scan read the whole file, so a
   * present value is never an undercount.
   */
  turnCount?: number;
  /**
   * Number of assistant responses, on the same exact-or-absent rule. A
   * session can be driven entirely through slash commands and still be
   * substantial work, so turnCount alone does not establish triviality.
   */
  assistantTurnCount?: number;
  /**
   * Spend in US dollars that this daemon has watched, which is a floor on the
   * session's lifetime cost rather than the whole of it. Transcripts carry no
   * cost data at all, so turns run before the daemon attached, or run from a
   * terminal, leave nothing to read; the SDK also resets its running total on
   * resume and on a mid-session clear. Absent when nothing has been spent
   * under our watch, never zero, and clients must label it as partial rather
   * than presenting it as the session total.
   */
  costUsd?: number;
  /**
   * Per-session GitHub Copilot usage summed by the daemon's Copilot proxy,
   * persisted by the daemon across restarts. Absent when the session has not
   * used the proxy.
   */
  copilotUsage?: CopilotSessionUsage;
  /**
   * Delegated work under this session: subagents and backgrounded tool runs.
   * An attached runner reports the live list, which wins while it is attached.
   * With no runner reporting, the daemon derives the list from the subagent
   * sidecars on disk, so rows survive a detach and observed sessions get them
   * too; those rows carry `origin: 'transcript'` and no live metrics, and
   * they are `'closed'` unless the sidecar was written moments ago, which is
   * the only thing on disk that says a subagent is still at work. Absent and
   * empty still mean different things: `[]` is a runner
   * saying it is watching and nothing is running, while absent covers both no
   * runner and no sidecars on disk — a derivation that finds nothing leaves
   * the field off rather than claiming a watcher's empty list.
   */
  tasks?: TaskSummary[];
  /**
   * The provider profile currently or most recently driving this session,
   * including a single profile with no fallback chain. The ID survives a
   * daemon restart without persisting credentials. Absent for CLI-auth
   * sessions; an explicit unprofiled launch clears the prior identity.
   */
  activeProfileId?: string;
  /**
   * Fallback switches this daemon has made for this session, oldest first.
   * Kept on the session record rather than written into the substrate
   * transcript: a switch is daemon-side routing around a quota failure, not
   * an agent turn, and it must survive independently of whatever the
   * substrate itself recorded (or failed to record) about the failure.
   */
  profileHistory?: ProfileSwitchRecord[];
  /** Path to the transcript file backing this session. */
  transcriptPath: string;
  /**
   * The cwd the session was launched from, when the transcript records one
   * that matches its project directory. Resume falls back to it when
   * `project.rootPath` (the last recorded cwd) no longer exists.
   */
  launchCwd?: string;
}

/**
 * One fallback switch a session's daemon made, for `Session.profileHistory`.
 * `statusDetail` is a legible sentence naming what triggered the switch (the
 * profile switched away from and the classified reason), so someone reading
 * the session later — not just the log — can tell a fallback happened.
 */
export interface ProfileSwitchRecord {
  /** The profile now driving the session, after this switch. */
  profileId: string;
  statusDetail: string;
  /** ISO timestamp of the switch. */
  at: string;
  /**
   * Present and set to 'manual' only for a switch a user requested through
   * `profiles.set`. Absent for an automatic quota fallback, matching every
   * record written before this field existed.
   */
  kind?: 'manual';
}

/**
 * What kind of delegated work a task row describes. Detached jobs (the M3
 * substrate) are deliberately not in this union: nothing produces them yet,
 * and a client that switched on a value nothing emits would be dead code.
 */
export type TaskKind = 'subagent' | 'tool-run';

/**
 * Lifecycle of a delegated task as the substrate reports it. 'stopped' is a
 * cancel that landed, distinct from 'error' so a client can word it as the
 * user's own doing rather than a failure.
 *
 * 'closed' is the one value no substrate reports: it belongs to a task
 * recovered from a sidecar on disk, where the record says the run happened but
 * nothing says whether it ended ok, errored or was cancelled. Reporting 'ok'
 * there would state an outcome nobody checked.
 *
 * A sidecar-derived row can still be 'running': a file written seconds ago
 * belongs to a subagent that has not finished. Such a row is running and
 * read-only at once — there is no runner behind it to stop — so the state
 * says what is happening and `origin` says what can be done about it.
 */
export type TaskState = 'running' | 'ok' | 'error' | 'stopped' | 'closed';

/**
 * Where a task row came from. 'runner' is a live runner's own report, with
 * metrics that keep moving and a task id `sessions.stopTask` accepts.
 * 'transcript' is derived from a subagent sidecar on disk: it carries no live
 * metrics and no live handle, so clients read this field to skip live-only
 * affordances rather than inferring them from missing metrics.
 */
export type TaskOrigin = 'runner' | 'transcript';

/**
 * One row of delegated work under a session: a subagent, or a tool run the
 * substrate tracks as a task. Metrics are whatever the substrate has reported
 * so far and grow as the task runs, so every one of them is optional — a task
 * that has just started reports none of them.
 */
export interface TaskSummary {
  /**
   * The substrate's task id. This is the handle `sessions.stopTask` takes,
   * and for a subagent it is also the sidecar transcript's agentId — the two
   * are the same string, which is what makes `sessions.subagentTranscript`
   * addressable from a live task row.
   */
  taskId: string;
  /** The tool_use block that started this task, when the substrate reported one. */
  toolUseId?: string;
  kind: TaskKind;
  /** Short human label: the task's description, or the tool name. */
  label: string;
  state: TaskState;
  /**
   * Which source produced this row. Absent means 'runner', so records from a
   * daemon that predates the field keep their meaning.
   */
  origin?: TaskOrigin;
  /** Subagent type name (e.g. 'general-purpose'). Subagent tasks only. */
  agentType?: string;
  /** Model the subagent ran on, when the source names one. */
  model?: string;
  /** Tool calls the task has made so far, as the substrate counts them. */
  stepCount?: number;
  /** Wall time the substrate reports for the task, in milliseconds. */
  elapsedMs?: number;
  /** Total tokens the task has spent, as the substrate reports them. */
  tokens?: number;
  /** Name of the most recent tool the task invoked. */
  lastToolName?: string;
  /**
   * What the task is doing right now, as the substrate last described it —
   * a live sub-step, not the task's identity. `label` stays fixed for the
   * task's whole life; this changes as it works.
   */
  detail?: string;
  /** ISO timestamp of when this daemon first saw the task start. */
  startedAt?: string;
}

/**
 * A daemon-stable reference to delegated work at any depth below one root
 * session. `taskKey` is deliberately not a provider's bare task id: different
 * providers (and different owner sessions) may use the same id, and a retry
 * receives a new key rather than reusing the prior execution's identity.
 */
export interface TaskRef {
  rootSessionId: string;
  taskKey: string;
}

/** Where a recursive task was observed to be parented, when that edge is known. */
export type TaskParent =
  | { kind: 'session'; sessionId: string }
  | { kind: 'task'; ref: TaskRef }
  | null;

/**
 * The additive, recursive task-tree projection. It complements rather than
 * replaces `Session.tasks`, whose direct-task shape remains wire-compatible
 * for existing clients.
 */
export interface TaskNode {
  ref: TaskRef;
  parent: TaskParent;
  /** Whether the provider supplied evidence for the parent edge. */
  parentage: 'verified' | 'unresolved';
  summary: TaskSummary;
  /** Provider-defined identifier; intentionally open for future substrates. */
  provider: string;
  /** Session or thread that owns the provider control handle, when known. */
  ownerSessionId?: string;
  /** Provider execution identity used for routing and stale-control guards. */
  executionId?: string;
  turnId?: string;
  lifetime: 'turn-bound' | 'background' | 'unknown';
  relationToOwnerTurn: 'blocking' | 'non-blocking' | 'unknown';
  observation: 'live' | 'historical' | 'unknown';
  control: {
    canStop: boolean;
    canOpenTranscript: boolean;
    stopScope: 'task' | 'subtree' | 'unknown';
  };
  /** Existing transcript routing identifiers, when the provider exposes them. */
  transcript?: { sessionId: string; agentId?: string; threadId?: string };
  /** Opaque monotonic revision used to reconcile snapshots and events. */
  revision: string;
}

/** A provider-owned, read-only transcript route for one canonical task. */
export type TaskTranscriptTarget =
  | { provider: 'claude'; sessionId: string; agentId: string }
  | { provider: 'codex'; sessionId: string; threadId: string };

/** A bounded page of the root-to-task breadcrumb. Cursors are daemon-opaque. */
export interface TaskTranscriptResolution {
  node: TaskNode;
  target: TaskTranscriptTarget;
  lineage: { nodes: TaskNode[]; nextCursor?: string };
}

// ---------------------------------------------------------------------------
// Detached process jobs
// ---------------------------------------------------------------------------

/** A daemon-owned process job, distinct from provider-native TaskNode work. */
export type DetachedJobKind = 'shell' | 'watcher' | 'adopted-process';
export type DetachedJobOwnership = 'managed' | 'observed';
export type DetachedJobState =
  | 'starting'
  | 'running'
  | 'stopping'
  | 'exited'
  | 'failed'
  | 'stopped'
  | 'lost'
  | 'unknown';

/** Public argv metadata. Environment values never cross this boundary. */
export interface DetachedJobCommand {
  executable: string;
  args: string[];
  /** Escaped display form supplied by the daemon; clients must not execute it. */
  display: string;
}

export interface DetachedJobProvenance {
  createdBy: 'agent' | 'user' | 'daemon-recovery';
  clientId?: string;
  sessionId?: string;
  turnId?: string;
  /** Exact creating subagent, if known. This does not make the job a TaskNode. */
  task?: TaskRef;
  provider?: string;
}

export interface DetachedJobOutput {
  /** Opaque daemon cursor: clients compare it only for equality and return it unchanged. */
  startCursor: string;
  endCursor: string;
  retainedBytes: number;
  truncatedBeforeCursor?: string;
  /** Bytes after the target agent's durable watermark; UI reads do not acknowledge them. */
  unreadBytes: number;
  unreadLines?: number;
  lastOutputAt?: string;
}

/**
 * Periodic sampling is represented for durable forward compatibility, but is
 * disabled until TASK-17.4 proves visible delivery and queue semantics. The
 * detachedJobs capability alone never authorizes periodic sampling.
 */
export interface DetachedJobSampling {
  mode: 'off' | 'manual' | 'periodic';
  intervalMs?: number;
  targetSessionId?: string;
  /** Opaque durable target-agent watermark. */
  sampledCursor: string;
  lastSampledAt?: string;
  lastSampleResult?: 'ok' | 'target-unavailable' | 'truncated' | 'error';
}

/** Creation-time request to send one terminal result to the originating session. */
export interface DetachedJobCompletion {
  state: 'pending' | 'delivered' | 'failed';
  reason?: string;
  deliveredAt?: string;
}

/** Public durable projection of a process job. It intentionally has no env field. */
export interface DetachedJob {
  jobId: string;
  kind: DetachedJobKind;
  ownership: DetachedJobOwnership;
  label: string;
  command?: DetachedJobCommand;
  cwd?: string;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  finishedAt?: string;
  provenance: DetachedJobProvenance;
  process?: { pid: number; procStart: string; verifiedAt: string };
  state: DetachedJobState;
  exit?: { code?: number; signal?: string; reason?: string };
  /** Runtime contract: daemon implementations report adopted observed jobs with `canStop: false`. */
  control: { canStop: boolean; canOpenTerminal: boolean };
  output: DetachedJobOutput;
  sampling: DetachedJobSampling;
  /** Present only when creation requested one on-exit completion delivery. */
  completion?: DetachedJobCompletion;
  stale?: { since: string; reason: 'daemon-disconnected' | 'process-unverified' | 'store-error' };
}

/** A bounded, decoded range of detached job output. */
export interface DetachedJobOutputChunk {
  stream: 'stdout' | 'stderr' | 'combined';
  text: string;
  start: string;
  end: string;
  at: string;
}

// ---------------------------------------------------------------------------
// ChatItem: the rendering unit. The daemon reduces transcript lines / SDK
// events into these; the webview never parses raw JSONL.
// ---------------------------------------------------------------------------

export interface DiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];
}

export interface ToolResultView {
  text?: string;
  stdout?: string;
  stderr?: string;
  isError?: boolean;
  /** Path to spilled full output when too large to inline. */
  persistedOutputPath?: string;
}

/**
 * Rollup of a delegated chain — a subagent's conversation, or a run of tool
 * calls a client groups together — so a collapsed row can say what happened
 * without the reader expanding it.
 *
 * Every field is derived from records already in hand, so a summary is exact
 * for what it saw. elapsedMs and filesTouched are absent rather than zero
 * when the chain gave nothing to measure: a chain whose records carry no
 * timestamps has an unknown duration, which is not the same as an instant one.
 */
export interface ChainSummary {
  /** Tool calls and subagent spawns in the chain. */
  stepCount: number;
  /** Distinct tool names, in the order they were first used. */
  toolNames: string[];
  /** Last timestamp minus first, when at least two records carried one. */
  elapsedMs?: number;
  /**
   * ISO timestamp of when the chain started, when anything in hand said so.
   *
   * Separate from elapsedMs because the two answer different questions. The
   * span is what the loaded records prove happened; the start is the anchor a
   * client needs to read a live chain against its own clock, so a lane that is
   * still working shows time passing rather than a figure that only moves when
   * the file behind it grows. For a truncated read this is the true first
   * record's time, recovered from the head of the file, not the first record
   * inside the window.
   */
  startedAt?: string;
  /** Distinct file paths the chain's tools touched, when any did. */
  filesTouched?: number;
  /**
   * What the chain's own API responses came to, in tokens (B46) — see
   * `chainTokens` for how, and for why it is that arithmetic and not a sum.
   *
   * Counted from the records rather than reported by the substrate, so it is
   * close to the running task's own figure rather than identical to it.
   * Measured over 419 real sidecars: exact on 342, -0.18% in aggregate,
   * and 15% low on the worst single run. Two things account for the gap —
   * only the active chain is counted, so an abandoned branch's responses are
   * left out, and a response whose records reduce to no item at all (an empty
   * thinking block is the observed case) has nothing to carry its usage.
   *
   * Absent rather than zero when no record in hand carried usage — an older
   * transcript, or a window that opens after the responses it is measuring.
   * Zero would claim a subagent cost nothing, which no run ever does.
   *
   * The chain's own responses only: a nested subagent's tokens belong to that
   * subagent's summary, the same way its tool calls count as one step here
   * rather than as all the steps it took.
   */
  tokens?: number;
  /** Worst outcome in the chain: an error anywhere makes the whole chain an error. */
  status: 'pending' | 'ok' | 'error';
}

/**
 * The metrics tail of a collapsed delegated row — "11 steps · 14s · grep,
 * read, bash". The caller supplies its own lead ("Explored the transcript
 * protocol") and joins the two, because the lead is a description and this is
 * arithmetic. Returns an empty string when the summary has nothing to report.
 *
 * Lives here rather than in the reducer so the daemon and every client word
 * the same numbers identically.
 */
export function formatChainSummary(
  summary: ChainSummary,
  options: { maxToolNames?: number } = {},
): string {
  const parts: string[] = [];
  if (summary.stepCount > 0) {
    parts.push(`${summary.stepCount} ${summary.stepCount === 1 ? 'step' : 'steps'}`);
  }
  if (summary.elapsedMs !== undefined) parts.push(formatDuration(summary.elapsedMs));
  const limit = options.maxToolNames ?? DEFAULT_SUMMARY_TOOL_NAMES;
  if (summary.toolNames.length > 0) {
    const shown = summary.toolNames.slice(0, limit);
    const extra = summary.toolNames.length - shown.length;
    parts.push(extra > 0 ? `${shown.join(', ')} +${extra}` : shown.join(', '));
  }
  return parts.join(' · ');
}

/** How many tool names a collapsed row lists before it starts counting the rest. */
export const DEFAULT_SUMMARY_TOOL_NAMES = 4;

/**
 * What a chain's own API responses came to, in tokens (B46).
 *
 * Counted the way the substrate counts a live task, so a row's figure does not
 * change meaning when the run settles and this summary takes over from the
 * runner's report: the context the newest response read, plus every token the
 * chain's responses generated. The CLI keeps exactly these two running values
 * — the latest response's input side, overwritten each time, and a cumulative
 * output — and adds them for the `total_tokens` it reports on a task.
 *
 * That is why the two halves arrive apart. Adding each response's context in
 * would count the same conversation over and over, once per turn: on a
 * measured sidecar it inflated the figure 12.6x above what the running task
 * had been reporting for the same work moments earlier.
 *
 * Deduplicated by response id, because the several items reduced from one
 * response each carry that response's usage — see ItemUsage — and taking the
 * largest reading of each, because the records of a response are written as it
 * streams and the earlier ones are partial.
 *
 * Nested subagents are not descended into: their tokens are their own
 * summary's, and folding them in would bill a parent lane twice for work the
 * child's lane already reports.
 *
 * Undefined when no item in hand carried usage at all, which is a different
 * statement from a chain that cost nothing.
 *
 * Lives beside formatChainSummary for the same reason it does: the daemon and
 * every client have to arrive at the same number from the same items.
 */
export function chainTokens(items: readonly ChatItem[]): number | undefined {
  // Insertion-ordered, so the last entry is the newest response in the chain.
  const byResponse = new Map<string, { contextTokens: number; outputTokens: number }>();
  for (const item of items) {
    const usage = 'usage' in item ? item.usage : undefined;
    if (usage === undefined) continue;
    const seen = byResponse.get(usage.responseId);
    if (seen === undefined) {
      byResponse.set(usage.responseId, {
        contextTokens: usage.contextTokens,
        outputTokens: usage.outputTokens,
      });
      continue;
    }
    // A counter within one response only ever grows, so the largest reading is
    // the finished one.
    if (usage.contextTokens > seen.contextTokens) seen.contextTokens = usage.contextTokens;
    if (usage.outputTokens > seen.outputTokens) seen.outputTokens = usage.outputTokens;
  }
  if (byResponse.size === 0) return undefined;
  let output = 0;
  let latestContext = 0;
  for (const entry of byResponse.values()) {
    output += entry.outputTokens;
    latestContext = entry.contextTokens;
  }
  return latestContext + output;
}

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;

/** Compact duration for a collapsed row: 800ms, 14s, 3m 5s, 1h 12m. */
export function formatDuration(elapsedMs: number): string {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return '';
  if (elapsedMs < MS_PER_SECOND) return `${Math.round(elapsedMs)}ms`;
  const totalSeconds = Math.round(elapsedMs / MS_PER_SECOND);
  if (totalSeconds < SECONDS_PER_MINUTE) return `${totalSeconds}s`;
  const totalMinutes = Math.floor(totalSeconds / SECONDS_PER_MINUTE);
  const seconds = totalSeconds % SECONDS_PER_MINUTE;
  if (totalMinutes < MINUTES_PER_HOUR) {
    return seconds === 0 ? `${totalMinutes}m` : `${totalMinutes}m ${seconds}s`;
  }
  const hours = Math.floor(totalMinutes / MINUTES_PER_HOUR);
  const minutes = totalMinutes % MINUTES_PER_HOUR;
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}

export interface ToolFileView {
  changeKind?: 'add' | 'delete' | 'update';
  previousPath?: string;
  /** Absolute path of the file this tool touched, when known. */
  filePath?: string;
  /** Structured diff for Edit/Write tools, straight from toolUseResult.structuredPatch. */
  structuredPatch?: DiffHunk[];
  /** Original patch when it does not use unified hunk headers. */
  diffText?: string;
}

/**
 * Why an attachment arrived without its bytes.
 *
 * 'too-large' — the single payload was over the reducer's per-image ceiling.
 * 'over-budget' — earlier images in the same load had already spent the
 * reducer's inline budget for the whole chain.
 * 'no-inline-view' — the panel has no renderer for this media type, so the
 * bytes would have crossed the wire only to be dropped. Documents take this.
 */
export type ChatAttachmentElision = 'too-large' | 'over-budget' | 'no-inline-view';

/**
 * A file attached to a user turn, as it survives into the transcript.
 *
 * The transcript stores images and documents as base64 content blocks that run
 * to hundreds of kilobytes each, and every one of them would ride the RPC
 * socket and the webview postMessage on each transcript load. So `data` is
 * carried only for what the panel can actually draw and only while the load's
 * budget allows: when it is absent, `elided` says which rule withheld it, and
 * `byteSize` still reports how big the file was.
 */
export interface ChatAttachment {
  kind: 'image' | 'document';
  /** Media type as the transcript declared it, e.g. image/png. */
  mediaType: string;
  /** Standard base64 of the file bytes, with no data: URI prefix. */
  data?: string;
  /** Decoded size of the file, present whether or not `data` is. */
  byteSize: number;
  elided?: ChatAttachmentElision;
}

/**
 * The tool the substrate calls to publish its working checklist. Its input is
 * the whole list, not a delta, so each call restates every entry.
 */
export const TODO_WRITE_TOOL = 'TodoWrite';

/**
 * The three states a checklist entry can be in, spelled as the tool spells
 * them. The wire vocabulary is kept verbatim rather than renamed to the
 * view's words, so a reader comparing a rendered card against the raw
 * transcript sees the same three tokens in both places.
 */
export type TodoStatus = 'pending' | 'in_progress' | 'completed';

/** One entry of the checklist. */
export interface TodoEntry {
  /** The work item in imperative form, e.g. "Add the reducer test". */
  content: string;
  status: TodoStatus;
  /**
   * Present-progressive wording for the same item, e.g. "Adding the reducer
   * test", which reads better while that item is the one in progress.
   *
   * Optional because it is not universal: the current tool schema requires it
   * and every entry in the local corpus carries it, but an older schema
   * (`content`/`id`/`priority`/`status`) is still present in stored todo
   * state, so a transcript written by that version has entries without it.
   * A card with no `activeForm` falls back to `content`.
   */
  activeForm?: string;
}

/** How a checklist stands: the three state counts plus their total. */
export interface TodoProgress {
  done: number;
  inProgress: number;
  notStarted: number;
  total: number;
}

/**
 * Count a checklist by state. Shared rather than recomputed per view so the
 * card's glyph counts and its "M of N done" line can never disagree, and so a
 * status derived elsewhere counts the same way.
 */
export function todoProgress(entries: readonly TodoEntry[]): TodoProgress {
  let done = 0;
  let inProgress = 0;
  let notStarted = 0;
  for (const entry of entries) {
    if (entry.status === 'completed') done += 1;
    else if (entry.status === 'in_progress') inProgress += 1;
    else notStarted += 1;
  }
  return { done, inProgress, notStarted, total: entries.length };
}

/** The count a checklist leads with, e.g. "3 of 8 done". */
export function formatTodoProgress(progress: TodoProgress): string {
  return `${progress.done} of ${progress.total} done`;
}

/**
 * What one API response read and wrote, carried by the items reduced from it.
 *
 * One response arrives as several transcript records — thinking, then text,
 * then each tool call — and every one of them repeats the same usage figures.
 * Summing the records would therefore multiply the figure by however many
 * blocks the response happened to contain; on a measured sidecar (62 records,
 * 26 responses) it more than doubled it. The response id is what collapses
 * them back to one, so it travels with the numbers rather than beside them.
 *
 * The two halves are kept apart rather than pre-added because they are
 * combined differently — see `chainTokens`. Input is a level that each
 * response restates, output is a quantity each response adds.
 */
export interface ItemUsage {
  /** `message.id` of the API response several items may share. */
  responseId: string;
  /**
   * input + cache-read + cache-creation for that response: the context it
   * read. Successive responses in one conversation each read the whole
   * context again, so these overlap almost entirely with each other.
   */
  contextTokens: number;
  /** What that response generated, which nothing else in the chain repeats. */
  outputTokens: number;
}

export type ChatItem =
  | {
      kind: 'user';
      id: string;
      text: string;
      /** Images and documents the user attached to this turn. */
      attachments?: ChatAttachment[];
      timestamp?: string;
    }
  | {
      kind: 'assistant-text';
      id: string;
      text: string;
      model?: string;
      timestamp?: string;
      usage?: ItemUsage;
    }
  | { kind: 'thinking'; id: string; text: string; timestamp?: string; usage?: ItemUsage }
  | {
      kind: 'tool';
      id: string; // toolUseId
      name: string;
      input: unknown;
      status: 'pending' | 'ok' | 'error';
      result?: ToolResultView;
      file?: ToolFileView;
      /** A single provider tool call can edit multiple files. */
      files?: ToolFileView[];
      timestamp?: string;
      usage?: ItemUsage;
      /**
       * When the result came back. `timestamp` is when the tool was called,
       * so a long-running tool's two ends are far apart and a chain measured
       * on call times alone would undercount its duration by the length of
       * its last call. Absent while the tool is still pending.
       */
      completedAt?: string;
    }
  | {
      kind: 'subagent';
      id: string; // toolUseId of the Task call
      /**
       * Sidecar transcript id: the `agentId` in
       * <project>/<sessionId>/subagents/agent-<agentId>.jsonl, and the same
       * string the substrate uses as a live task id. Present whenever the
       * sidecar was located, which is what `sessions.subagentTranscript`
       * needs to open it.
       */
      agentId?: string;
      agentType: string;
      description: string;
      model?: string;
      status: 'pending' | 'ok' | 'error';
      items: ChatItem[];
      /** Rollup of `items`, so a collapsed row needs no second pass. */
      summary?: ChainSummary;
      timestamp?: string;
      usage?: ItemUsage;
    }
  | {
      kind: 'todo';
      id: string; // toolUseId of the TodoWrite call
      /** The whole checklist as of this call, in the order the tool gave it. */
      entries: TodoEntry[];
      /**
       * Whether a later call has restated the list is deliberately NOT a field
       * here. Each call carries the full checklist, so the transcript holds one
       * of these per revision and only the newest should render open — but
       * which one is newest depends on the whole loaded conversation, and a
       * backward page is reduced by its own reducer that cannot see the window
       * below it. A flag written at reduce time would claim two cards were
       * current after a page loads. The view derives it instead.
       */
      timestamp?: string;
      usage?: ItemUsage;
    }
  | { kind: 'compaction'; id: string; summary: string; timestamp?: string }
  | { kind: 'system'; id: string; subtype?: string; text: string; timestamp?: string }
  | {
      kind: 'permission-request';
      id: string; // requestId
      toolName: string;
      input: unknown;
      timestamp?: string;
    };

export type ChatItemKind = ChatItem['kind'];

// ---------------------------------------------------------------------------
// Daemon status
// ---------------------------------------------------------------------------

export interface CodexAvailability {
  state: 'available' | 'not-installed' | 'signed-out' | 'error';
  message?: string;
  versionWarning?: string;
}

/** Optional feature contracts exposed by a daemon that implements them. */
export interface DaemonCapabilities {
  /** Recursive task projection and `tasks.*` RPCs. */
  taskTree?: { rpcVersion: 1; storeVersion: 1 };
  /**
   * Detached process-job RPCs. Periodic sampling is enabled only when
   * `periodicSampling === true`; absent or false means disabled. This flag
   * advertises support and never starts runtime sampling by itself.
   */
  detachedJobs?: { rpcVersion: 1; storeVersion: 1; periodicSampling?: boolean };
  /** Daemon-stored starred and recent model IDs (`models.shortlist.*`). */
  modelShortlist?: { rpcVersion: 1 };
  /** Copilot inference credential RPCs; advertised only while the daemon's feature flag is on. */
  copilotInference?: { rpcVersion: 1 };
}

/**
 * Where the GitHub token for Copilot inference comes from. `vscode` means a
 * client pushes it; `gh` means the daemon runs the gh CLI itself.
 */
export type CopilotInferenceTokenSource = 'vscode' | 'gh';

/**
 * Copilot inference availability. `available`, `signed-out` and `no-copilot`
 * use the names of the Copilot provider design's availability states; that
 * type is not on this branch, so this one mirrors it and the two should be
 * merged into one when both reach main.
 */
export type CopilotInferenceState = 'disabled' | 'checking' | 'signed-out' | 'no-copilot' | 'unavailable' | 'available';

/** Why the daemon could not read a token from the gh CLI. */
export type CopilotGhFailureCode = 'gh-missing' | 'gh-not-logged-in' | 'gh-timeout' | 'gh-failed';

/** `data` of the AuthRequired error from copilotInference.setCredential when the gh read failed. */
export interface CopilotCredentialErrorData {
  ghFailure: CopilotGhFailureCode;
}

/** Copilot inference status. Never carries a token. */
export interface CopilotInferenceStatus {
  state: CopilotInferenceState;
  /** Token source from the last setCredential; absent until one arrives. */
  source?: CopilotInferenceTokenSource;
  /** GitHub login supplied with the credential, when known. */
  login?: string;
  /** What to do or what went wrong, for display. */
  message?: string;
}

export interface DaemonStatus {
  codex?: CodexAvailability;
  version: string;
  pid: number;
  /** Set when Claude Code reports auth_required — background work will stall. */
  authRequired?: boolean;
  /**
   * Build stamp of the running daemon bundle (git short SHA, `-dirty` when the
   * tree had uncommitted changes, plus a build timestamp). Absent on daemons
   * built before stamping existed, which clients treat as skewed.
   */
  buildId?: string;
  /** Epoch ms when this daemon process started serving. */
  startedAt?: number;
  /** Absent on older daemons and on implementations without optional features. */
  capabilities?: DaemonCapabilities;
  /** Copilot inference availability; `state: 'disabled'` when the daemon's feature flag is off. */
  copilotInference?: CopilotInferenceStatus;
}

export interface PermissionRequestPayload {
  /** The owning session owns the permission response route. */
  sessionId: string;
  /** Handle for this pending request. */
  requestId: string;
  toolName: string;
  input: unknown;
  /** Provider-reported subagent provenance, when the request has it. */
  agentId?: string;
  /** Provider-reported tool-call provenance, when the request has it. */
  toolUseId?: string;
  /** Canonical task only when provider evidence was already available. */
  task?: TaskRef;
  /** Explicitly distinguishes no verified task mapping from an omitted old field. */
  taskProvenance?: 'verified' | 'unresolved';
}

export type PermissionBehavior = 'allow' | 'deny';

/**
 * Permission modes the Claude Agent SDK accepts, in the order clients should
 * offer them. Mirrors the SDK's PermissionMode union (sdk.d.ts, 0.3.226);
 * a session may still report a mode outside this list when its transcript
 * was written by a different Claude Code version, so values arriving on the
 * wire are preserved as written rather than narrowed to this set.
 */
export const PERMISSION_MODES = [
  'default',
  'acceptEdits',
  'plan',
  'dontAsk',
  'auto',
  'bypassPermissions',
] as const;

export type PermissionMode = (typeof PERMISSION_MODES)[number];

/** Whether a wire value names a permission mode this build knows how to set. */
export function isPermissionMode(value: string): value is PermissionMode {
  return (PERMISSION_MODES as readonly string[]).includes(value);
}

export interface PermissionModeChoice {
  value: PermissionMode;
  /** Short label for a picker row. */
  label: string;
  /** What the mode does to permission prompts. */
  description: string;
}

/**
 * Picker presentation for the supported modes, so every client names them the
 * same way. Descriptions follow the SDK's documented behavior.
 */
export const PERMISSION_MODE_CHOICES: readonly PermissionModeChoice[] = [
  {
    value: 'default',
    label: 'Default',
    description: 'Prompt for anything not already allowed',
  },
  {
    value: 'acceptEdits',
    label: 'Accept edits',
    description: 'Auto-accept file edits, prompt for everything else',
  },
  {
    value: 'plan',
    label: 'Plan',
    description: 'Plan only; no tools run',
  },
  {
    value: 'dontAsk',
    label: "Don't ask",
    description: 'Never prompt; deny anything not pre-approved',
  },
  {
    value: 'auto',
    label: 'Auto',
    description: 'A model classifier approves or denies each prompt',
  },
  {
    value: 'bypassPermissions',
    label: 'Bypass permissions',
    description: 'Skip all permission checks',
  },
];

export interface PermissionResponse {
  sessionId: string;
  requestId: string;
  behavior: PermissionBehavior;
  updatedInput?: unknown;
  message?: string;
}

/**
 * One file offered to the composer's @-mention picker.
 *
 * Paths are resolved against the session's own working directory, not the
 * client's open workspace: a session running in a worktree or another repo
 * mentions files the agent can actually read from where it runs.
 */
export interface FileSuggestion {
  /** Absolute path, for opening the file. */
  path: string;
  /** Path relative to the session's working directory, with forward slashes. */
  relative: string;
  /** Final path segment, so a picker can show the name apart from its directory. */
  name: string;
}

/**
 * Matches `files.search` returns when the caller names no limit. Clients read
 * the limit off the result too, so this is only their default for the answer
 * they build when they never reach the daemon.
 */
export const FILE_SEARCH_LIMIT = 50;

/**
 * One matched transcript record, as `sessions.search` returns it.
 *
 * The snippet is a verbatim slice of the transcript, never a summary, and
 * `ranges` are offsets into that slice — so highlighting them highlights the
 * text the person actually wrote. `cursor` is the byte offset just past the
 * matched record's line, which is what `sessions.loadEarlier` pages against,
 * so a client can navigate to the hit without a second lookup.
 */
export interface SearchHit {
  provider?: AgentProvider;
  sessionId: string;
  /** The session's real working directory, or '' when no record recorded one. */
  projectPath: string;
  sessionTitle: string;
  /**
   * The matched record's uuid, or '' for a title marker — those carry no uuid,
   * so a title hit opens the session rather than scrolling to a record.
   */
  uuid: string;
  timestamp?: string;
  field: SearchField;
  /** Verbatim transcript text around the match. */
  snippet: string;
  /** Match offsets within `snippet`, as `[start, length]` pairs. */
  ranges: [start: number, length: number][];
  /** Byte offset past the matched line, as a string. Feeds sessions.loadEarlier. */
  cursor: string;
  score: number;
}

/** Where a search hit's text came from. Mirrors @sessionplane/transcript's SearchField. */
export type SearchField = 'title' | 'user' | 'assistant' | 'thinking' | 'tool_input' | 'tool_output';

/** GitHub Copilot usage summed over one session's proxied requests. */
export interface CopilotSessionUsage {
  /** Credits billed (1 credit = 0.01 USD). */
  credits: number;
  /** Proxied requests counted. */
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
}
