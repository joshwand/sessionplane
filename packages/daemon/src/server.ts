// WS JSON-RPC server. One HTTP server on loopback; /rpc upgrades to WebSocket
// with bearer-token auth. Requests dispatch to handlers; server->client events
// are JSON-RPC notifications carrying a per-connection seq.

import { createServer, type IncomingMessage, type Server } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { constants, existsSync, lstatSync, readdirSync, statSync } from 'node:fs';
import { lstat, open, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  agentIdFromToolResult,
  ChainReducer,
  DEFAULT_WINDOW_MAX_BYTES,
  isRecordLine,
  isTurnStart,
  listSidecars,
  loadSidecarChain,
  loadSubagents,
  parseLine,
  summarizeChain,
  readTailWindow,
  readWindowBefore,
  snapWindowToTurnStart,
  streamParsedLines,
  transcriptPathFor,
  type RawEnvelope,
  type RawMessage,
  type TailWindow,
} from '@sessionplane/transcript';

import { forkSession } from '@anthropic-ai/claude-agent-sdk';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import { ModelDiscoveryService } from './model-discovery.js';
import { openAiCompatibleDiscoveryAdapter } from './discovery/openai-compatible.js';
import { openRouterDiscoveryAdapter } from './discovery/openrouter.js';
import { createCopilotDiscoveryAdapter } from './discovery/copilot.js';
import { CopilotUsageStore, copilotUsageStorePath } from './copilot-usage-store.js';

import { missingCwdMessage, resolveResumeCwd } from './resume-cwd.js';
import { validateEnvironment, type CopilotCredentialErrorData, type ModelShortlistKey } from '@sessionplane/protocol';
import { GhTokenError } from './copilot-credential.js';
import type {
  ChatItem,
  DaemonStatus,
  EventMap,
  EventName,
  JsonRpcRequest,
  RpcMethod,
  RpcRequestMap,
} from '@sessionplane/protocol';
import { COPILOT_PROXY_TRANSPORT, USD_PER_CREDIT, isPermissionMode, PERMISSION_MODES, MODEL_SHORTLIST_STAR_LIMIT, RpcErrorCodes, translateLiveModel, validateProfile } from '@sessionplane/protocol';

import type {
  AgentProvider,
  ProfileFallbackParam,
  ProfileSwitchRecord,
  ProviderProfile,
  Session,
  SessionStatus,
  TaskSummary,
} from '@sessionplane/protocol';

import { AttachmentError, validateAttachments, type UserContentBlock, type ValidatedAttachments } from './attachments.js';
import {
  credentialSafeSummary,
  resolveProfile,
  resolveCredential,
  type ResolvedProfile,
} from './provider-profile.js';
import {
  classifyProviderError,
  nextFallbackEntry,
  type ProfileFallbackEntry,
} from './provider-fallback.js';
import {
  stopRunnerWithDeadline,
  type ReplaceRunnerOptions,
  type ReplaceRunnerResult,
} from './runner-process-control.js';
import { SessionService } from './sessions.js';
import {
  loadProfileFallbackStore,
  profileFallbackStorePath,
  saveProfileFallbackStore,
  type PersistedProfileState,
} from './profile-fallback-store.js';
import {
  loadModelListStore,
  modelListStorePath,
  saveModelListStore,
} from './model-list-store.js';
import {
  loadModelShortlistStore,
  modelShortlistStorePath,
  parseShortlistKey,
  recordRecent,
  saveModelShortlistStore,
  setStarred,
  shortlistFor,
  type ModelShortlistStore,
} from './model-shortlist-store.js';
import { ReadStateStore, readStatePath } from './read-state.js';
import { buildActivity, type ActivityInput } from './activity.js';
import { ColdTaskCache } from './cold-tasks.js';
import { SessionFeed, TAIL_SNAPSHOT_LINES } from './feed.js';
import { validateCodexNativeInputs } from './codex-session-features.js';
import { loadCodexPage } from './codex-history.js';
import { searchCodex, searchCodexSession, mergeProviderSearch } from './codex-search.js';
import { CodexFeed } from './codex-feed.js';
import { CodexCatalog } from './codex-catalog.js';
import { IdleRelease, resolveIdleReleaseGraceMs } from './idle-release.js';
import { listCommands } from './commands.js';
import { listFileHistoryVersions, readFileHistoryVersion } from './file-history.js';
import { FILE_SEARCH_LIMIT, FileIndex } from './file-search.js';
import { SearchAbortedError, SearchParamsError, SearchService } from './search.js';
import {
  createWorktree,
  gitRepoRoot,
  listWorktrees,
  locateWorktree,
  mergeWorktree,
  removeWorktree,
  BranchNotMergedError,
  MergeConflictError,
  RepoDirtyError,
  WorktreeDirtyError,
  type WorktreeInfo,
} from './worktree.js';
import { configureLog, describeError, log } from './log.js';
import { traceRpcEntered, traceRunnerSend } from './latency-trace.js';
import {
  copilotInferenceEnabled,
  CopilotInferenceService,
  COPILOT_DISABLED_MESSAGE,
  disabledCopilotInferenceStatus,
  normalizeCredentialText,
  type CopilotInferenceServiceOptions,
} from './copilot-inference.js';
import {
  CopilotLaunchRefusal,
  CopilotTransport,
  type CopilotLaunchContext,
  type CopilotTransportOptions,
} from './copilot-transport.js';
import { Observer, isBackgroundDriver, type ExternalSessionState } from './observer.js';
import { BUILD_ID, DAEMON_VERSION } from './build-info.js';
import { BUSY_RUNNER_STATUSES } from './idle.js';
import { readEffectiveSettings, withClaudeConfigDir } from './settings.js';
import { ClaudeSdkRunner, findClaudeExecutable } from './runners/claude-sdk.js';
import { CodexRunner } from './runners/codex.js';
import { sweepOrphanedCodexServers } from './runners/codex-orphans.js';
import { CodexConnectionPool } from './runners/codex-pool.js';
import { isCodexInstalled } from './runners/codex-executable.js';
import { readAuthRequired } from './auth-status.js';
import { fetchClaudeModelListAtStartup, fetchCodexModelListAtStartup, STARTUP_MODEL_LIST_FETCH_TIMEOUT_MS } from './model-list-fetch.js';
import type {
  ModelChoice,
  Runner,
  RunnerContextUsage,
  RunnerStartOptions,
  RunnerStatus,
  RunnerStatusError,
} from './runners/runner.js';
import type { DaemonEnv } from './env.js';
import { envInt, resolveSidecarMaxBytes } from './env.js';
import { TaskRegistry, TaskRegistryError, taskRegistryPath, type TaskRegistryEvent } from './task-registry.js';
import { TaskService } from './task-service.js';
import { JobRegistry, JobRegistryError } from './job-registry.js';
import { JobOutputStore, JobOutputStoreError, cursorDistance, type OutputProjection } from './job-output-store.js';
import type { OutputStream } from './job-output-disk.js';
import { JobSupervisorConnection, JobSupervisorError } from './job-supervisor.js';
import { ManagedJobs, ManagedJobError } from './managed-jobs.js';
import { AdoptedJobs, AdoptedJobError, type AdoptedJobsHooks } from './adopted-jobs.js';
import { JobSessionDelivery, JobSessionDeliveryError, type PreparedJobMessage } from './job-session-delivery.js';
import { JobDeliveryReceipts, JobDeliveryReceiptError } from './job-delivery-receipts.js';
import { JobCompletionDelivery } from './job-completion-delivery.js';
import { JobSampleContextBuilder, JobSampleContextError } from './job-sample-context.js';
import { JobResourceRuntime } from './job-resource-runtime.js';
import { JobResourceError } from './job-resource-service.js';
import { JobOutputBudgetError } from './job-output-budget.js';
import { JobRetirementService } from './job-retirement-service.js';
import { discoverClaudeTasks } from './claude-task-discovery.js';
import { discoverCodexTasks } from './codex-task-discovery.js';
import type { CodexRequest } from './codex-history.js';

export interface DaemonServerInfo {
  port: number;
  token: string;
}

interface Connection {
  socket: WebSocket;
  seq: number;
  /** sessionId -> unsubscribe fn */
  subscriptions: Map<string, () => void>;
  /**
   * Aborts this connection's in-flight transcript search. A client that types
   * and searches again wants the newer answer, and the older scan is pure cost
   * once its query is stale, so the newer request cancels it.
   */
  search: AbortController | undefined;
  /** Roots explicitly requested by this client; task scans are never global. */
  taskRoots: Set<string>;
}

export interface RunnerFactory {
  (events: ConstructorParameters<typeof ClaudeSdkRunner>[0]): Runner;
}

type ChatFeed = SessionFeed | CodexFeed;

/**
 * Copies a session transcript into a new session file and returns the new id.
 * Defaults to the SDK's forkSession; tests swap in a fixture-aware copier.
 * No project dir is passed: the SDK locates the source transcript by session
 * id across every project directory under its config root, which sidesteps
 * cwd-mangling mismatches between a session's recorded cwd and the directory
 * its transcript actually lives in.
 */
export interface ForkFn {
  (sessionId: string, options: { upToMessageId?: string }): Promise<{ sessionId: string }>;
}

const discoveryProfileSchema = z.object({
  id: z.string().trim().min(1), displayName: z.string(),
  // The copilot-proxy transport has no endpoint of its own, so only it may leave this empty.
  baseUrl: z.union([z.literal(''), z.string().url().refine((url) => /^https?:/.test(url))]),
  transport: z.literal(COPILOT_PROXY_TRANSPORT).optional(),
  harnessBaseUrl: z.object({ claude: z.string().url().optional(), codex: z.string().url().optional() }).optional(),
  harnesses: z.array(z.enum(['claude', 'codex'])).min(1),
  credentialEnvVar: z.string().optional(), env: z.record(z.string()).optional(),
  anthropicCredentialVar: z.enum(['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']).optional(),
  noAuth: z.boolean().optional(),
  catalog: z.array(z.object({ id: z.string().min(1), canonical: z.string().min(1), displayName: z.string().optional(), contextLength: z.number().finite().positive().optional(), pricing: z.object({ inputPerMillionTokens: z.number().finite().nonnegative(), outputPerMillionTokens: z.number().finite().nonnegative() }).optional() })).min(1),
  primaryModel: z.string(), subagentModel: z.string(),
  modelDiscovery: z.object({ kind: z.literal('openai-compatible'), url: z.string().url().optional() }).optional(),
}).refine((profile) => profile.baseUrl !== '' || profile.transport === COPILOT_PROXY_TRANSPORT);
const modelsDiscoverSchema = z.object({ profile: discoveryProfileSchema, credential: z.string().optional(), refresh: z.boolean().optional() });
const copilotSetCredentialSchema = z.object({
  source: z.enum(['vscode', 'gh']),
  token: z.string().optional(),
  login: z.string().optional(),
  clear: z.boolean().optional(),
})
const modelShortlistGetSchema = z.object({ key: z.unknown() })
const modelShortlistStarSchema = z.object({ key: z.unknown(), modelId: z.string(), starred: z.boolean() })
const modelsListSchema = z.object({ sessionId: z.string().optional(), provider: z.enum(['claude', 'codex']).optional(), refresh: z.boolean().optional() })
  .refine((p) => !(p.sessionId !== undefined && (p.provider !== undefined || p.refresh !== undefined)));

export interface DaemonServerOptions {
  forkFn?: ForkFn;
  /**
   * Schedules the deferred daemon.shutdown teardown. Defaults to a real
   * `setTimeout(fn, 0)`; tests override it to capture the callback and fire
   * it under their own control, so a runner registered "between the reply
   * and the deferred hook" can be reproduced deterministically instead of
   * racing real timers against real sockets.
   */
  scheduleTeardown?: (fn: () => void) => void;
  /** Overrides WAITING_REFRESH_MS; tests use a short interval. */
  waitingRefreshMs?: number;
  /** Overrides the idle-release grace period (env SESSIONPLANE_IDLE_RELEASE_GRACE_MS); 0 disables release. */
  idleReleaseGraceMs?: number;
  /** Override/disable Codex discovery; primarily an integration-test seam. */
  codexCatalog?: CodexCatalog | null;
  /**
   * Sidecar listing behind the cold-task derivation. Tests substitute one to
   * count how often the directory is actually read.
   */
  listSidecars?: typeof listSidecars;
  /** Test seam for the Copilot inference feature flag (env SESSIONPLANE_COPILOT_INFERENCE); avoids process.env races. */
  copilotInferenceEnabled?: boolean;
  /** How long the Copilot proxy stays open after the last Copilot runner stops. */
  copilotProxyLingerMs?: number;
  /** Test seam: builds the Copilot proxy. */
  createCopilotProxy?: CopilotTransportOptions['createProxy'];
  /** Test seam for the Copilot inference service's gh runner, fetch and clock. */
  copilotInferenceOptions?: Partial<Pick<CopilotInferenceServiceOptions, 'exec' | 'now' | 'clientOptions'>>;
  /** Test seam for the approved feature flag; avoids process.env races. */
  taskTreeEnabled?: boolean;
  /** Test seam for bounded, read-only Codex task discovery. */
  taskCodexRequest?: CodexRequest;
  /** Test seam for the detached-job read-side feature gate. */
  detachedJobsEnabled?: boolean;
  /** Test seam for the ten-Hz job-event coalescing timer. */
  scheduleJobEventFlush?: (fn: () => void) => ReturnType<typeof setTimeout> | undefined;
  /**
   * Overrides INTERRUPT_SEND_TIMEOUT_MS; tests use a short interval to
   * exercise the timeout path without waiting on the real duration.
   */
  interruptSendTimeoutMs?: number;
  /** Test seam for the per-job supervisor entry point. */
  supervisorScript?: string;
  /** Explicit administrator/test roots for adopted-process log tailing. */
  adoptedJobLogRoots?: readonly string[];
  /** Injected process evidence for isolated adopted-process tests. */
  adoptedJobIdentity?: AdoptedJobsHooks['identity'];
  /** Test seam for bounded observed-process lifecycle polling. */
  adoptedJobPollMs?: number;
  /** Overrides the interested-root reconciliation interval. */
  taskRefreshMs?: number;
  /**
   * Test seam for the startup model-list catalog fetch (TASK-97 AC #3):
   * overrides which providers listen() tries to fetch a list for when none
   * is cached, and with what. Omit to use the real per-provider fetchers,
   * gated on that provider actually being installed/configured/authorized
   * for this daemon (see fetchDefaultModelListFetchers). Supplying this
   * option replaces that gating entirely -- a test-supplied entry always
   * runs, whether or not the real CLI is present on the test machine.
   */
  modelListFetchers?: Partial<Record<AgentProvider, () => Promise<ModelChoice[]>>>;
  /** Injectable discovery service for deterministic endpoint tests. */
  modelDiscoveryService?: ModelDiscoveryService;
}

/** Environment variable that can disable the task-tree and detached-job services. */
export const DETACHED_JOBS_ENV_VAR = 'SESSIONPLANE_DETACHED_JOBS';
/** Value of DETACHED_JOBS_ENV_VAR that turns both services off; any other value leaves them on. */
export const DETACHED_JOBS_DISABLED_VALUE = '0';

/** Placeholder rootPath for sessions whose transcript never recorded a cwd. */
const UNKNOWN_PROJECT_ROOT = '(unknown)';

/** Both services default to on; the environment variable is an emergency opt-out. */
function detachedServicesDefaultEnabled(): boolean {
  return process.env[DETACHED_JOBS_ENV_VAR] !== DETACHED_JOBS_DISABLED_VALUE;
}

/** Appended to the source title when the store has not yet titled the fork. */
const FORK_TITLE_SUFFIX = ' (fork)';

/** The standalone daemon ships .js; the extension copies it beside daemon.mjs. */
function defaultSupervisorScript(): string {
  const directory = dirname(fileURLToPath(import.meta.url));
  const extension = join(directory, 'job-supervisor.mjs');
  return existsSync(extension) ? extension : join(directory, 'job-supervisor.js');
}

function plainManagedProvenance(value: unknown): value is { sessionId?: string; turnId?: string; task?: { rootSessionId: string; taskKey: string } } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some((key) => key !== 'sessionId' && key !== 'turnId' && key !== 'task')) return false;
  if (record.sessionId !== undefined && (typeof record.sessionId !== 'string' || !record.sessionId || record.sessionId.length > 512)) return false;
  if (record.turnId !== undefined && (typeof record.turnId !== 'string' || !record.turnId || record.turnId.length > 512)) return false;
  if (record.task !== undefined) {
    if (!record.task || typeof record.task !== 'object' || Array.isArray(record.task)) return false;
    const task = record.task as Record<string, unknown>;
    if (Object.keys(task).some((key) => key !== 'rootSessionId' && key !== 'taskKey')
      || typeof task.rootSessionId !== 'string' || !task.rootSessionId || task.rootSessionId.length > 512
      || typeof task.taskKey !== 'string' || !task.taskKey || task.taskKey.length > 512) return false;
  }
  return true;
}

/** ~/.claude/history.jsonl is read tail-only within this byte budget. */
const HISTORY_READ_BUDGET_BYTES = 512 * 1024;

/** Upper bound on the per-request line count for sessions.loadEarlier. */
const LOAD_EARLIER_MAX_LINES = 5000;

/**
 * Byte cap on window growth while loadEarlier hunts backward for a turn start;
 * past this the page is served unsnapped rather than read without bound.
 */
const SNAP_GROWTH_MAX_BYTES = 8 * 1024 * 1024;

/** history.list entry cap when the caller does not pass a limit. */
const HISTORY_DEFAULT_LIMIT = 50;

/**
 * How often a session that is sitting on a question gets re-published so its
 * "waiting 4m" clause advances. Nothing else changes about such a session, so
 * without this tick the elapsed figure freezes at whatever it read when the
 * session went quiet. It is also how a subagent that a session SessionPlane merely
 * observes is seen to start and to stop, since a sidecar growing on disk
 * raises no event either. The tick only runs while a client is connected and
 * at least one session needs revisiting, both of which are in-memory checks.
 */
const WAITING_REFRESH_MS = 15_000;
const TASK_REFRESH_MS = 15_000;

/**
 * How long handleQuotaFailure waits for the superseded runner's stop() to
 * resolve before proceeding with the switch anyway. ClaudeSdkRunner.stop()
 * ends in `await this.consumeLoop`, which has no bound of its own and will
 * not return while the underlying subprocess is wedged — a plausible
 * neighbour of the quota failure that triggered this switch in the first
 * place. Waiting unconditionally would leave quotaFailureInFlight set
 * forever, which is worse than proceeding: every later sessions.send would
 * take the queue branch and return {ok:true} into a map nothing will ever
 * flush, so the session would accept input indefinitely and do nothing with
 * it. Proceeding while stop() keeps draining in the background is safe
 * because handleQuotaFailure bumps this session's runnerEpoch before any
 * await runs, which has already made the old runner's callbacks dead to this
 * session by the time this timeout could fire.
 */
const QUOTA_SWITCH_STOP_TIMEOUT_MS = 5_000;

/**
 * Sessions whose last published record is remembered, so the waiting tick can
 * re-render an elapsed clause without going back to the store. Bounded because
 * a long-lived daemon publishes for a lot of sessions over its life; the tick
 * only ever needs the handful that are currently blocked, and a session that
 * has fallen out takes the authoritative path instead.
 */
const PUBLISHED_CACHE_MAX = 200;

/**
 * Coalescing window for title-marker pushes. The CLI can append several
 * title lines (custom-title, ai-title, summary) in a burst; one republish
 * after the burst settles carries the final winner.
 */
const TITLE_PUSH_DEBOUNCE_MS = 250;

/**
 * The statuses a running subagent sidecar is allowed to speak over.
 *
 * All three are a session with nothing left to say for itself: the transcript
 * ended and no driver is reporting. 'running' is left out because it is
 * already the answer, and 'needs-input' and 'error' are left out because they
 * are facts about the parent that a busy child says nothing about — a session
 * parked on a permission request is still parked while its subagent works.
 *
 * Excluding 'error' does not on its own protect a run that failed, which is
 * why the promotion also checks statusDetail: an error detaches the runner
 * that reported it, and from that moment the status derived from disk is
 * 'unknown' — in this set — while the failure is still the thing the user
 * needs to read.
 */
const SIDECAR_PROMOTABLE_STATUSES = new Set<SessionStatus>(['idle', 'done', 'unknown']);

/**
 * Diagnostic message prefix when overlay() discards a detached runner's stale
 * task list and falls back to ColdTaskCache instead.
 */
const DETACHED_RUNNER_TASKS_IGNORED = 'ignoring stale runner tasks';

/**
 * Refuse a permission mode this build cannot set. Modes travel as plain
 * strings on the wire, so a client (or an older extension) can name one the
 * SDK would not accept; saying so is better than passing it down and having
 * the substrate decide what it means.
 */
function assertSupportedPermissionMode(mode: string): void {
  if (isPermissionMode(mode)) return;
  throw new RpcError(
    RpcErrorCodes.InvalidParams,
    `unsupported permission mode '${mode}'; expected one of ${PERMISSION_MODES.join(', ')}`,
  );
}

/** Live runner facts layered onto session records while a runner is attached. */
interface RunnerState {
  model?: string;
  permissionMode?: string;
  contextUsage?: RunnerContextUsage;
  /**
   * Delegated tasks the runner is tracking. Lives here rather than beside
   * cost because a task id only means anything to the CLI process that minted
   * it: when the runner goes, so does every id, and this map is already the
   * one cleared on runner exit.
   */
  tasks?: TaskSummary[];
}

/**
 * What this daemon has watched a session spend. Runners report a running
 * total for the run they are driving, and a run starts over from zero on
 * every resume and on a mid-session reset, so the figure a client sees is the
 * finished runs plus the live one rather than whichever run reported last.
 */
interface SessionCost {
  /** Runs that have ended, or been superseded by a reset. */
  baseUsd: number;
  /** Latest running total from the run in progress. */
  runUsd: number;
}

/**
 * Decimal places kept when totalling spend. Repeated addition of the
 * substrate's figures otherwise leaves 0.30000000000000004 in a field a
 * client renders next to a dollar sign; six places is far below a cent.
 */
const COST_DECIMALS = 6;

/**
 * Upper bound on how long sessions.interruptAndSend waits for its runner to
 * confirm interruption and yield idle. Deliberately shorter than the
 * extension RPC client's own timeout (30s, see daemon-client.ts's
 * RPC_TIMEOUT_MS) so a stuck wait surfaces as this handler's own clear
 * rejection — naming what it was waiting on — instead of the client giving
 * up first and leaving this promise, and the staged replacement it guards,
 * parked in the daemon with no one left listening. Back-to-back turns (a
 * runner fed a new send before the previous one's interrupt+idle handshake
 * completes) are exactly the case that can stall this wait indefinitely: see
 * TASK-93.
 */
const INTERRUPT_SEND_TIMEOUT_MS = 20_000;

/**
 * A replacement turn staged by sessions.interruptAndSend. `interruptConfirmed`
 * and `yielded` only matter on the wait-for-idle path (decision 6.3.B,
 * Codex and any runner without `sendsAfterInterruptAck`); the send-after-ack
 * path (6.3.A, Claude) delivers as soon as `interrupt()` resolves and never
 * needs `yielded` to become true.
 */
interface PendingInterruptSend {
  runner: Runner;
  text: string;
  attachments?: UserContentBlock[];
  clientMessageId?: string;
  estimate?: RpcRequestMap['sessions.send']['result']['attachedTokens'];
  interruptConfirmed: boolean;
  yielded: boolean;
  resolve: (result: RpcRequestMap['sessions.send']['result']) => void;
  reject: (error: Error) => void;
  timeoutTimer: ReturnType<typeof setTimeout>;
}

export class DaemonServer {
  readonly sessions: SessionService;
  private readonly feeds = new Map<string, ChatFeed>();
  private readonly runners = new Map<string, Runner>();
  /**
   * Provider and profile id an attached runner is driving, recorded by
   * attach() at the same time it inserts into `runners` and cleared
   * everywhere a runner is dropped from that map. Lets listModels() find
   * other same-provider/same-profile runners without a findSessionAnywhere
   * call per runner (a live read for a Codex runner), and lets it tell a
   * profiled runner's custom catalog apart from the shared unprofiled one:
   * profileId undefined means the runner is unprofiled.
   */
  private readonly runnerContext = new Map<string, { provider: AgentProvider; profileId: string | undefined }>();
  /** A replacement turn staged behind an interrupt; see PendingInterruptSend. */
  private readonly interruptSends = new Map<string, PendingInterruptSend>();
  private readonly interruptSendTimeoutMs: number;
  /** Stops attached runners that stay idle and unreferenced past the grace period. */
  private readonly idleRelease: IdleRelease;
  /** Runner-reported model/mode/context per attached session; cleared on runner exit. */
  private readonly runnerState = new Map<string, RunnerState>();
  /**
   * Spend per session, kept for as long as this daemon runs. Unlike the model
   * and context overlay it outlives its runner: money a turn cost stays spent
   * after the runner that spent it goes away.
   */
  private readonly sessionCost = new Map<string, SessionCost>();
  /** When each attached runner last changed status, for "waiting 4m" clauses. */
  private readonly runnerStatusSince = new Map<string, { status: RunnerStatus; at: number }>();
  /**
   * The text a driver gave for an error status, per session. Kept apart from
   * runnerState because an error detaches the runner that reported it: the
   * overlay dies with the runner, while the reason the run died is the one
   * thing the user still needs to read afterwards.
   */
  private readonly statusDetail = new Map<string, string>();
  /**
   * Sessions carrying a statusDetail that a refused resume put there, rather
   * than a runner failure. Tracked apart from the map because these are the
   * only reasons this daemon has to withdraw on its own.
   */
  private readonly resumeRefusals = new Set<string>();
  /**
   * The ordered provider-profile fallback chain a session was started or
   * resumed with, when one was configured: index 0 is the profile currently
   * driving (or that most recently drove) the session, later indices are
   * profiles to try when the earlier ones exhaust on quota grounds. Secrets
   * inside these entries live only here, in daemon memory, for the life of
   * this map entry — never persisted, never echoed back over RPC.
   */
  private readonly profileChains = new Map<string, ProfileFallbackEntry[]>();
  /**
   * The profile entry of a session started or resumed with a profile but no
   * fallbacks, which therefore has no profileChains entry. Kept only so a
   * runner restart can relaunch under the same profile and session projections
   * identify it; it never feeds quota fallback. Same secret-in-memory-only rule as
   * profileChains.
   */
  private readonly soloProfiles = new Map<string, ProfileFallbackEntry>();
  /** Index into `profileChains.get(sessionId)` naming the entry currently driving. */
  private readonly profileChainIndex = new Map<string, number>();
  /** Fallback switches made for a session, oldest first; overlaid onto Session.profileHistory. */
  private readonly profileHistoryEntries = new Map<string, ProfileSwitchRecord[]>();
  /**
   * Disk mirror of profileHistoryEntries plus the profile id it left driving,
   * keyed the same way. Unlike profileChains this holds no secret (just
   * profile ids and the prose statusDetail already in ProfileSwitchRecord),
   * so it is safe to write to profileFallbackStorePath and is what lets
   * activeProfileId/profileHistory survive a daemon restart for a session no
   * runner currently has attached. Loaded once in listen(); every mutation to
   * profileHistoryEntries below has a matching update here plus a write via
   * writeProfileFallbackStore(), and every point that clears
   * profileHistoryEntries clears the matching entry here too, so the file
   * follows the same lifecycle its in-memory counterpart already has.
   */
  private readonly profileFallbackStore = new Map<string, PersistedProfileState>();
  private readonly profileFallbackStorePath: string;
  /** Ordered persistence jobs, including fire-and-forget create/remove updates. */
  private profileFallbackWrites: Promise<void> = Promise.resolve();
  /**
   * Whether the runner currently attached under a session id was started
   * with `fresh: true` (a `sessionId:` launch, not `resume:`). A quota
   * switch reads this before building the fallback's RunnerStartOptions: a
   * session whose only turn ever run is the one that just failed has never
   * been written to any substrate under any profile, fallback included, so
   * the fallback must also launch fresh rather than trying to resume a
   * session id the new provider has never heard of.
   */
  /** Fresh Codex identity survives catalog metadata appearing before its first rollout. */
  private readonly freshCodexThreads = new Set<string>();
  private readonly runnerFresh = new Map<string, boolean>();
  /**
   * Bumped by attach() every time it starts a runner for a session id, so a
   * closure created by an earlier attach() call can tell it has been
   * superseded by a later one even after `this.runners` has already
   * forgotten it (an errored runner is removed from `runners` immediately
   * but can still legitimately self-recover and report further status —
   * only a genuinely new attach() should silence it).
   *
   * Values come from `nextRunnerEpoch` below, a single process-global
   * counter, rather than from a per-session `(current ?? 0) + 1`. A
   * per-session counter is an ABA hazard: clearFallbackChainState deletes a
   * session's entry here (on ordinary exit, teardown, or removal), and a
   * per-session scheme would then hand the very next attach() for that same
   * session id epoch 1 again — the same value a still-alive runner from a
   * prior epoch-1 attach captured in its own closure (the self-recovering
   * errored runner the comment above describes). That runner's events would
   * then wrongly pass isLive() against the new attach's session state. A
   * global monotonic counter never repeats a value for any session id, so
   * deleting this map's entry only forgets the current value — it can never
   * cause a future value to collide with a past one.
   */
  private readonly runnerEpoch = new Map<string, number>();
  /** Source of values for `runnerEpoch`; see that field's doc comment. */
  private nextRunnerEpoch = 0;
  /**
   * Session ids with a quota-failure switch currently in progress. Two
   * quota errors arriving close together for the same session must not both
   * read the same profileChainIndex and both attach a runner; the second
   * one to reach handleQuotaFailure while the first is still in flight is
   * dropped rather than serialized, since the first will finish the switch
   * (or fail it) on its own.
   */
  private readonly quotaFailureInFlight = new Set<string>();
  /**
   * Resolvers waiting on a session's quota-failure switch (see
   * `quotaFailureInFlight`) to finish, keyed by session id. A session mid-switch
   * has no entry in `this.runners` at all — it was removed from that map
   * before the replacement runner's attach() completes — so worktree
   * teardown (`stopRunnersUnder`) cannot see it there and would otherwise
   * skip it entirely, letting a pending attach() start a fresh subprocess
   * with cwd inside a directory teardown is about to remove. Populated by
   * `waitForQuotaSwitch` and drained by `handleQuotaFailure`'s own `finally`,
   * so a waiter is woken the moment the switch this daemon is actually
   * tracking (success or failure) is done, rather than polling.
   */
  private readonly quotaSwitchWaiters = new Map<string, (() => void)[]>();
  /**
   * Sessions whose in-flight quota switch (see `quotaFailureInFlight`) was
   * abandoned by a sessions.interrupt that arrived while no runner was yet
   * attached to replay or queue into. handleQuotaFailure consults this right
   * after its own attach() succeeds: rather than replaying the buffered turn
   * or any mid-switch queue into a runner the user already asked to cancel,
   * it stops that runner immediately instead. Cleared here (once consumed)
   * and by applyProfileChain/clearFallbackChainState, mirroring
   * pendingSendsDuringSwitch so an abandon from one run can never bleed into
   * a later one under the same session id.
   */
  private readonly abandonedSwitches = new Set<string>();
  /**
   * Session ids that have already been logged for ignoring stale runner tasks.
   * overlay() logs once per session when a detached runner's task list is
   * discarded in favor of ColdTaskCache; this set prevents logging repeatedly
   * on every tick. The session is removed when the condition clears
   * (runner re-attaches or runnerState is cleaned up).
   */
  private readonly detachedRunnerLogged = new Set<string>();
  /**
   * The most recent user turn sent to an attached runner, kept only for a
   * session with a fallback chain configured. A quota failure detaches the
   * runner that was mid-turn, so nothing else remembers what the user asked;
   * replaying this text (and attachments) on the next profile is what makes
   * the fallback resume the interrupted turn rather than leave it dropped.
   */
  private readonly bufferedTurns = new Map<
    string,
    { text: string; attachments?: readonly UserContentBlock[] }
  >();
  /**
   * The subagent model designation actually in effect for a session's live
   * runner — what was last written to CLAUDE_CODE_SUBAGENT_MODEL — kept
   * apart from `current.profile.subagentModel` because after one fallback
   * switch the two can differ: the profile's declared default need not equal
   * what a prior switch's `nextFallbackEntry` translation actually selected.
   * handleQuotaFailure reads this (falling back to the profile's own default
   * only when nothing has run yet) so a second hop translates from the
   * designation genuinely in effect rather than redriving from the first
   * profile's declared default every time.
   */
  private readonly liveSubagentModel = new Map<string, string>();
  /**
   * sessions.send calls that arrived while a quota-triggered switch was
   * between detaching the old runner and delivering the replayed turn to the
   * new one. A send here would otherwise either be rejected outright (the
   * window between the old runner's removal and the new one's attach) or
   * risk landing on the new runner ahead of the still-unsent replay (the
   * window between attach() registering the new runner and handleQuotaFailure
   * actually sending the replay) — both drop or reorder a turn the user sent
   * in good faith. handleQuotaFailure flushes this, in order, immediately
   * after the replay it owns, so nothing here can ever be sent ahead of it.
   */
  private readonly pendingSendsDuringSwitch = new Map<
    string,
    { text: string; attachments?: readonly UserContentBlock[]; clientMessageId?: string }[]
  >();

  /**
   * Queues a turn behind an in-flight quota/manual switch (quotaFailureInFlight),
   * shared by sessions.send and interruptAndSend's direct-send branch (no
   * turn active) so both land in the same queue handleQuotaFailure flushes,
   * rather than one of them risking a send straight to a runner that is
   * mid-teardown or landing ahead of the still-unsent replay.
   */
  private queueSendDuringSwitch(sessionId: string, entry: { text: string; attachments?: readonly UserContentBlock[]; clientMessageId?: string }): void {
    const queue = this.pendingSendsDuringSwitch.get(sessionId) ?? [];
    queue.push(entry);
    this.pendingSendsDuringSwitch.set(sessionId, queue);
  }
  /** Undecided permission requests per attached session, keyed by request id. */
  private readonly pendingPermissions = new Map<string, Map<string, EventMap['permission.request']['request']>>();
  /** Most recent record any client received per session; insertion-ordered for eviction. */
  private readonly lastPublished = new Map<string, Session>();
  private readonly titlePushTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** True while a waiting-tick pass is in flight, so passes cannot overlap. */
  private refreshingWaiting = false;
  /** Last non-empty model list any runner produced; served after runners exit. */
  /**
   * Last known model list per provider. Populated from a live runner's
   * listModels() and mirrored to modelListStorePath on every update, so a
   * 'done' session (no runner anywhere) still serves the models its
   * provider last reported, including across a daemon restart.
   */
  private readonly modelListCache = new Map<AgentProvider, ModelChoice[]>();
  private readonly modelDiscovery: ModelDiscoveryService;
  private readonly modelListRefreshes = new Map<AgentProvider, Promise<RpcRequestMap['models.list']['result']>>();
  private readonly modelListStorePath: string;
  /** Per-session read state; opened in listen(), absent before then. */
  private readState: ReadStateStore | undefined;
  /** When this daemon observed each session enter needs-input. */
  private readonly needsInputSince = new Map<string, string>();
  private modelListWrites: Promise<void> = Promise.resolve();
  private modelShortlists: ModelShortlistStore = new Map();
  private modelShortlistWrites: Promise<void> = Promise.resolve();
  private readonly modelShortlistStorePath: string;
  /** See DaemonServerOptions.modelListFetchers; undefined means "compute the real gated set". */
  private readonly modelListFetcherOverrides: Partial<Record<AgentProvider, () => Promise<ModelChoice[]>>> | undefined;
  /**
   * listen() never awaits this (a wedged fetch must not delay or fail
   * startup), but tests need to know when the background pass has settled;
   * kept for the same reason modelListWrites is, and accessed the same way.
   */
  private modelListFetchStartup: Promise<void> = Promise.resolve();
  /** Sessions we started that have no transcript on disk yet. */
  private readonly runnerNotices = new Map<string, ChatItem[]>();
  private readonly created = new Map<string, Session>();
  private readonly connections = new Set<Connection>();
  /** Swappable for tests. */
  runnerFactory: RunnerFactory = (events) => new ClaudeSdkRunner(events);
  /** Codex counterpart, separate so existing Claude-focused tests can keep replacing runnerFactory. */
  private readonly codexPool: CodexConnectionPool;
  codexRunnerFactory: RunnerFactory = (events) =>
    new CodexRunner(events, (handlers) =>
      this.codexPool.lease(handlers));
  /** Swappable for tests; the default routes through the SDK's forkSession. */
  readonly forkFn: ForkFn;
  /** Swappable for tests; see DaemonServerOptions.scheduleTeardown. */
  private readonly scheduleTeardown: (fn: () => void) => void;
  private http: Server | undefined;
  private wss: WebSocketServer | undefined;
  /** Drives the periodic re-publish of blocked sessions; see WAITING_REFRESH_MS. */
  private waitingRefreshTimer: ReturnType<typeof setInterval> | undefined;
  private readonly waitingRefreshMs: number;
  private taskRefreshTimer: ReturnType<typeof setInterval> | undefined;
  private readonly taskRefreshMs: number;
  /** Present only while the Copilot inference feature flag is on. */
  readonly copilotInference: CopilotInferenceService | undefined;
  private readonly copilotTransport: CopilotTransport;
  /** Durable per-session Copilot credit and token totals. */
  private readonly copilotUsage: CopilotUsageStore;
  /** Sessions whose current run goes through the Copilot proxy; their spend is Copilot credits, not the SDK estimate. */
  private readonly copilotRunSessions = new Set<string>();
  private readonly resumesInFlight = new Map<string, Promise<{ ok: true }>>();
  private readonly taskTreeEnabled: boolean;
  private readonly detachedJobsEnabled: boolean;
  private readonly scheduleJobEventFlush: (fn: () => void) => ReturnType<typeof setTimeout> | undefined;
  private readonly supervisorScript: string;
  private readonly adoptedJobLogRoots: readonly string[];
  private readonly adoptedJobIdentity: AdoptedJobsHooks['identity'];
  private readonly adoptedJobPollMs: number | undefined;
  private readonly taskCodexRequest: CodexRequest | undefined;
  private taskService: TaskService | undefined;
  private jobRegistry: JobRegistry | undefined;
  private jobOutput: JobOutputStore | undefined;
  private managedJobs: ManagedJobs | undefined;
  private adoptedJobs: AdoptedJobs | undefined;
  private jobResources: JobResourceRuntime | undefined;
  private terminalGrantTimer: ReturnType<typeof setInterval> | undefined;
  private jobRetirement: JobRetirementService | undefined;
  private retirementTimer: ReturnType<typeof setInterval> | undefined;
  private retirementMaintenance: Promise<void> | undefined;
  private jobAdmissionOpen = false;
  /** Fenced before owner retirement; reads, capture and delivery must drain. */
  private readonly retiringJobs = new Set<string>();
  private readonly jobReadActivities = new Map<string, Set<Promise<unknown>>>();
  /** Shared durable fence for manual samples and creation-time completion results. */
  private jobDeliveryReceipts: JobDeliveryReceipts | undefined;
  private jobCompletionDelivery: JobCompletionDelivery | undefined;
  /** One admitted delivery/job/second, four across the daemon/second. */
  private readonly jobSampleAdmissions = new Map<string, number>();
  private readonly globalSampleAdmissions: number[] = [];
  private samplePreparations = 0;
  /** Once a job directory advertises a supervisor, never reclaim its disk in
   * this daemon lifetime merely because a descriptor later disappears. */
  private supervisorOwnedOutput = new Set<string>();
  /** Timed batches cap visible job invalidations at ten events per second/job. */
  private readonly pendingJobUpdates = new Set<string>();
  private readonly pendingJobOutput = new Map<string, { start: string; end: string; bytes: number; lines?: number; at: string; target?: string }>();
  private readonly managedOutputEnds = new Map<string, string>();
  private jobUpdateFlushScheduled = false;
  private jobUpdateFlushTimer: ReturnType<typeof setTimeout> | undefined;
  readonly token: string;
  /** Epoch ms this server object came up; reported in daemon.status. */
  readonly startedAt = Date.now();
  /**
   * Invoked when a client asks the daemon to exit via daemon.shutdown. Set by
   * the entry point to its shutdown routine; unset in tests, where the RPC
   * validates and replies without tearing anything down.
   */
  onShutdownRequested: ((reason: string) => void) | undefined;
  /** Invoked for daemon.shutdown {whenIdle}; wired to the IdleGovernor. */
  onRetireWhenIdle: (() => void) | undefined;

  readonly observer: Observer;

  /** Disk-derived task rows for sessions no runner is reporting on. */
  private readonly coldTasks: ColdTaskCache;

  /** Briefly-cached file listings per session cwd, behind files.search. */
  private readonly files = new FileIndex();

  /** Transcript search plus its extract cache, behind sessions.search. */
  private readonly search: SearchService;

  constructor(
    readonly env: DaemonEnv,
    token?: string,
    options: DaemonServerOptions = {},
  ) {
    configureLog(env);
    sweepOrphanedCodexServers();
    this.codexPool = new CodexConnectionPool({
      ...(env.codexHome === undefined ? {} : { env: { CODEX_HOME: env.codexHome } }),
    });
    this.profileFallbackStorePath = profileFallbackStorePath(env);
    this.modelListStorePath = modelListStorePath(env);
    this.modelShortlistStorePath = modelShortlistStorePath(env);
    this.modelListFetcherOverrides = options.modelListFetchers;
    this.modelDiscovery = options.modelDiscoveryService ?? new ModelDiscoveryService({ logger: { warn: (message) => log('warn', message) } });
    if (!options.modelDiscoveryService) {
      this.modelDiscovery.registerAdapter(openAiCompatibleDiscoveryAdapter);
      this.modelDiscovery.registerAdapter(openRouterDiscoveryAdapter);
      this.modelDiscovery.registerAdapter(createCopilotDiscoveryAdapter(() => this.copilotInference?.client));
    }
    this.sessions = new SessionService(env, {
      onDiffStatUpdate: (sessionId) => void this.pushSessionUpdate(sessionId),
      onSessionsRemoved: (sessionIds) => this.publishRemoved(sessionIds),
      codexCatalog: options.codexCatalog === undefined
        ? (env.codexHome === undefined ? null : new CodexCatalog({ transportFactory: () => this.codexPool.lease() }))
        : options.codexCatalog,
    });
    this.search = new SearchService(this.sessions.store, {
      // Reuse the listing the sidebar already keeps warm rather than rescanning
      // the whole store per keystroke; see listSessionsForSearch for why that
      // costs the search nothing in freshness.
      listSessions: () => this.sessions.listSessionsForSearch(),
    });
    this.codexPool.subscribe(notification => {
      if (notification.method === 'thread/deleted' || notification.method === 'thread/archived') {
        const threadId = codexNotificationThreadId(notification.params);
        if (threadId !== undefined) this.onCodexRemoved(threadId);
      }
      if (notification.method === 'thread/name/updated') {
        const threadId = codexNotificationThreadId(notification.params);
        if (threadId !== undefined) {
          // The notification is authoritative and can precede visibility from
          // a catalog read. Publish it first so a stale read cannot make a
          // live title appear unchanged after a successful rename.
          const threadName = codexNotificationThreadName(notification.params);
          const known = this.lastPublished.get(threadId) ?? this.created.get(threadId);
          if (threadName !== undefined && known !== undefined) {
            this.publish({ ...known, title: threadName });
            this.sessions.invalidate();
          } else {
            // A client has no current session projection to correct. Refresh
            // only in that case, or when a provider clears its name and the
            // catalog must select its preview fallback.
            this.sessions.invalidate();
            void this.pushSessionUpdate(threadId).catch(() => undefined);
          }
        }
      }
      void this.handleCodexTaskNotification(notification.method, notification.params).catch(() => undefined);
    });
    this.token = token ?? randomBytes(32).toString('hex');
    this.observer = new Observer(
      env,
      () => void this.onObserverChange(),
      () => void this.broadcastStatus(),
    );
    this.forkFn = options.forkFn ?? ((sessionId, forkOptions) => this.sdkFork(sessionId, forkOptions));
    this.scheduleTeardown = options.scheduleTeardown ?? ((fn) => setTimeout(fn, 0));
    this.waitingRefreshMs = options.waitingRefreshMs ?? WAITING_REFRESH_MS;
    this.taskRefreshMs = options.taskRefreshMs ?? TASK_REFRESH_MS;
    this.copilotInference = (options.copilotInferenceEnabled ?? copilotInferenceEnabled())
      ? new CopilotInferenceService({
          ...options.copilotInferenceOptions,
          userAgent: `SessionPlane/${DAEMON_VERSION}`,
          onCredentialNeeded: () => {
            for (const connection of this.connections) this.notify(connection, 'copilotInference.credentialNeeded', {});
          },
          onStatusChanged: () => void this.broadcastStatus(),
          log: (message) => log('info', message),
        })
      : undefined;
    this.copilotUsage = new CopilotUsageStore(copilotUsageStorePath(env));
    this.copilotTransport = new CopilotTransport(this.copilotInference, {
      onUsage: (sessionId, delta) => {
        this.copilotUsage.add(sessionId, delta);
        this.publishRunnerFacts(sessionId);
      },
      userAgent: `SessionPlane/${DAEMON_VERSION}`,
      ...(options.copilotProxyLingerMs !== undefined ? { lingerMs: options.copilotProxyLingerMs } : {}),
      ...(options.createCopilotProxy !== undefined ? { createProxy: options.createCopilotProxy } : {}),
      log: (message) => log('info', message),
    });
    this.taskTreeEnabled = options.taskTreeEnabled ?? detachedServicesDefaultEnabled();
    this.detachedJobsEnabled = options.detachedJobsEnabled ?? detachedServicesDefaultEnabled();
    this.scheduleJobEventFlush = options.scheduleJobEventFlush ?? ((fn) => setTimeout(fn, 100));
    this.interruptSendTimeoutMs = options.interruptSendTimeoutMs ?? INTERRUPT_SEND_TIMEOUT_MS;
    this.idleRelease = new IdleRelease({
      graceMs: options.idleReleaseGraceMs ?? resolveIdleReleaseGraceMs(),
      isReleasable: (sessionId) => this.isIdleReleasable(sessionId),
      release: (sessionId, idleMs) => void this.releaseIdleRunner(sessionId, idleMs),
    });
    this.supervisorScript = options.supervisorScript ?? defaultSupervisorScript();
    this.adoptedJobLogRoots = options.adoptedJobLogRoots ?? [];
    this.adoptedJobIdentity = options.adoptedJobIdentity;
    this.adoptedJobPollMs = options.adoptedJobPollMs;
    this.taskCodexRequest = options.taskCodexRequest;
    this.coldTasks = new ColdTaskCache(
      options.listSidecars === undefined ? {} : { list: options.listSidecars },
    );
  }

  /**
   * Default ForkFn. The SDK resolves its session root from CLAUDE_CONFIG_DIR,
   * falling back to ~/.claude, and exports no filesystem-backed SessionStore
   * to point elsewhere (only InMemorySessionStore), so when the daemon's root
   * differs the env var is set for the duration of the call and restored
   * afterwards, via the same lock-serialized helper settings reads use. RPC
   * dispatch does not await handlers, so concurrent callers of either seam
   * could otherwise interleave their env mutations.
   */
  private onCodexRemoved(sessionId: string): void {
    // Retire the live owner before publishing removal; its exit callback is stale.
    const runner = this.runners.get(sessionId);
    this.rejectInterruptSend(sessionId, 'The session was removed before the replacement message could be sent.');
    this.runners.delete(sessionId);
    this.runnerContext.delete(sessionId);
    this.runnerEpoch.delete(sessionId);
    this.runnerState.delete(sessionId);
    this.feeds.get(sessionId)?.dispose();
    this.feeds.delete(sessionId);
    for (const connection of this.connections) {
      connection.subscriptions.get(sessionId)?.();
      connection.subscriptions.delete(sessionId);
    }
    this.sessions.invalidate();
    this.publishRemoved([sessionId]);
    void runner?.stop().catch(() => undefined);
  }

  /**
   * Pool notifications are a lifecycle invalidation source, not a text-stream
   * source. Public for fixture tests; production calls it from the shared pool.
   */
  async handleCodexTaskNotification(method: string, params: unknown): Promise<void> {
    const threadId = codexNotificationThreadId(params);
    if (threadId === undefined) return;
    if (method === 'thread/archived') {
      await this.refreshInterestedTaskRoots();
      return; // archive is historical retention, never deletion
    }
    if (method === 'thread/deleted') {
      const service = this.taskService;
      if (service !== undefined) {
        const roots = new Set<string>();
        for (const connection of this.connections) for (const root of connection.taskRoots) roots.add(root);
        for (const root of roots) {
          await service.removeByIdentity(root, {
            provider: 'codex', ownerSessionId: root, providerTaskId: threadId, executionId: null,
          }).catch(() => undefined);
        }
      }
      return;
    }
    if (method === 'thread/updated' || method === 'thread/statusChanged' || method === 'thread/started') {
      await this.refreshInterestedTaskRoots();
    }
  }

  private async sdkFork(
    sessionId: string,
    forkOptions: { upToMessageId?: string },
  ): Promise<{ sessionId: string }> {
    return withClaudeConfigDir(this.env.claudeDir, () => forkSession(sessionId, forkOptions));
  }

  private async onObserverChange(): Promise<void> {
    // Push fresh decorated sessions for everything the observer knows about,
    // plus any session whose refusal reason this change retired — that one is
    // typically no longer in the snapshot at all, which is exactly why it
    // needs republishing.
    const republish = new Set(this.clearSettledRefusals());
    for (const state of this.observer.snapshot().values()) republish.add(state.sessionId);
    for (const sessionId of republish) {
      await this.pushSessionUpdate(sessionId);
      this.refreshTaskRootIfInterested(sessionId);
    }
  }

  /**
   * Session ids currently parked on a question, from either driver: a runner
   * we host that reported needs-input, or an external process the observer
   * saw waiting.
   */
  private blockedSessionIds(): Set<string> {
    const blocked = new Set<string>();
    for (const [sessionId, runner] of this.runners) {
      if (runner.status === 'needs-input') blocked.add(sessionId);
    }
    for (const state of this.observer.snapshot().values()) {
      if (state.status === 'needs-input') blocked.add(state.sessionId);
    }
    return blocked;
  }

  /**
   * Sessions the periodic tick has to revisit, because something about them
   * moves with the clock rather than with an event.
   *
   * A blocked session's "waiting 4m" clause is one. The other two are the
   * disk-derived task rows: a subagent of a session SessionPlane only observes
   * starts and stops writing its sidecar with nothing to announce either, so
   * a session someone is watching is revisited in case one appeared, and a
   * session already showing one is revisited until it settles. Without the
   * second of those a promoted row would be published once and stay
   * 'running' for the rest of the daemon's life.
   */
  private tickingSessionIds(): Set<string> {
    const ticking = this.blockedSessionIds();
    for (const sessionId of this.feeds.keys()) ticking.add(sessionId);
    for (const sessionId of this.coldTasks.runningSessionIds()) ticking.add(sessionId);
    return ticking;
  }

  /** The status a session's live driver reports right now, if it has one. */
  private liveStatusFor(sessionId: string): SessionStatus | undefined {
    const runner = this.runners.get(sessionId);
    if (runner !== undefined) return mapRunnerStatus(runner.status);
    return this.observer.lookup(sessionId)?.status;
  }

  /**
   * Re-publish every blocked session so its "waiting 4m" clause keeps up with
   * the clock. The observer only pushes when a session's status, reason or pid
   * changes, and none of those change while someone is simply not answering.
   *
   * All this needs to change is a rendered duration, so it re-renders the
   * record the client already holds rather than reading the store: going
   * through findSession would rescan every transcript on disk on a timer, to
   * move one number. What it re-renders is whatever any path last handed a
   * client — every such path runs through decorate, and decorate remembers its
   * result — so the tick can only ever re-send fields the client already has.
   * The fast path additionally requires that the remembered record still agree
   * with the live driver about the status; anything else — a session whose
   * status moved, or one nobody has been told about — takes the authoritative
   * path.
   *
   * Re-rendering goes through decorate rather than withActivity so the runner
   * overlay and the observer's `needs` are re-applied too, and the tick is
   * non-reentrant: the authoritative branch awaits a store read that can
   * outlast the interval, and two of them in flight could otherwise land out
   * of order and leave the older record remembered.
   */
  private async refreshWaitingSessions(): Promise<void> {
    if (this.refreshingWaiting) return;
    if (this.connections.size === 0) return;
    const ticking = this.tickingSessionIds();
    if (ticking.size === 0) return;
    this.refreshingWaiting = true;
    try {
      for (const sessionId of ticking) {
        const previous = this.lastPublished.get(sessionId);
        if (previous === undefined || previous.status !== this.liveStatusFor(sessionId)) {
          await this.pushSessionUpdate(sessionId);
          continue;
        }
        // The tick is one of the paths that already decorate a session, so it
        // is also where a session's disk-derived rows revalidate.
        const tasksChanged = await this.coldTasks.revalidate(sessionId, previous.transcriptPath);
        // Re-read rather than reuse `previous`: revalidate() is a store await
        // this loop does not hold refreshingWaiting exclusively against — a
        // concurrent sessions.list or other decorate()-calling RPC can publish
        // a fresher record for this session while it was in flight. Rendering
        // from the pre-await snapshot here would then remember and broadcast
        // that older record right back over the newer one, which is the exact
        // regression this tick exists to prevent, just reached by a second
        // path: not two ticks racing (the reentrancy guard above already
        // covers that) but a tick racing a same-tick sibling call.
        const base = this.lastPublished.get(sessionId) ?? previous;
        const refreshed = this.decorate(base);
        // Below a minute the clause reads in seconds and below an hour in
        // minutes, so most ticks would re-send the identical sentence.
        if (!tasksChanged && refreshed.activity?.summary === base.activity?.summary) continue;
        this.publish(refreshed);
      }
    } finally {
      this.refreshingWaiting = false;
    }
  }

  /**
   * Build the feed for a Claude transcript. Title markers appended while the
   * feed is live schedule one debounced republish of the session, so open tabs
   * and the sidebar pick up the new title. Wired here, once per feed, rather
   * than per subscribing connection.
   */
  private createSessionFeed(session: Session): SessionFeed {
    const sessionId = session.sessionId;
    return new SessionFeed(session.transcriptPath, {
      onTitleMarker: () => this.scheduleTitlePush(sessionId),
    });
  }

  private scheduleTitlePush(sessionId: string): void {
    const pending = this.titlePushTimers.get(sessionId);
    if (pending !== undefined) clearTimeout(pending);
    const timer = setTimeout(() => {
      this.titlePushTimers.delete(sessionId);
      this.sessions.invalidate();
      void this.pushSessionUpdate(sessionId).catch(() => undefined);
    }, TITLE_PUSH_DEBOUNCE_MS);
    timer.unref?.();
    this.titlePushTimers.set(sessionId, timer);
  }

  private clearTitlePushTimers(): void {
    for (const timer of this.titlePushTimers.values()) clearTimeout(timer);
    this.titlePushTimers.clear();
  }

  /** Broadcast one session's current decorated record to every client. */
  private async pushSessionUpdate(sessionId: string): Promise<void> {
    const session = await this.decoratedSession(sessionId);
    if (session === undefined) return;
    this.publish(session);
  }

  /**
   * Send a session record to every client and remember it. Every
   * session.updated goes through here.
   */
  private publish(session: Session): void {
    this.remember(session);
    for (const connection of this.connections) {
      this.notify(connection, 'session.updated', { session });
    }
  }

  /**
   * Announce sessions the store scan found missing — a transcript deleted or
   * moved out from under the clients holding it, which they have no other way
   * to hear about.
   *
   * A session with an attached runner is held back instead: the runner is
   * still driving it and its exit republishes the record, so announcing it
   * removed here would strike a live row. Held-back ids are returned to the
   * caller, which keeps them in its known set so the next scan offers them
   * again once the runner is gone.
   *
   * A `created` placeholder for one of these ids is stale by construction: an
   * id only reaches this list after a scan saw its transcript, which is the
   * point at which the placeholder stops standing for anything. Dropping it
   * keeps sessions.list from re-listing a session that is no longer on disk.
   */
  private publishRemoved(sessionIds: string[]): string[] {
    const suppressed: string[] = [];
    for (const sessionId of sessionIds) {
      this.created.delete(sessionId);
      this.freshCodexThreads.delete(sessionId);
      this.runnerNotices.delete(sessionId);
      if (this.runners.has(sessionId)) {
        suppressed.push(sessionId);
        continue;
      }
      this.lastPublished.delete(sessionId);
      this.statusDetail.delete(sessionId);
      this.resumeRefusals.delete(sessionId);
      this.clearFallbackChainState(sessionId);
      // The session itself is gone, transcript included, so its persisted
      // fallback record has nothing left to describe. This is the only place
      // that drops it: clearFallbackChainState's other callers fire on runner
      // lifecycle (an ordinary exit, a worktree teardown), after which the
      // session and its transcript remain readable and must keep showing which
      // profile served them.
      this.forgetPersistedProfileFallback(sessionId);
      this.copilotUsage.delete(sessionId);
      this.copilotRunSessions.delete(sessionId);
      this.coldTasks.forget(sessionId);
      for (const connection of this.connections) {
        this.notify(connection, 'session.removed', { sessionId });
      }
    }
    return suppressed;
  }

  /**
   * The daemon's own status, shared by the daemon.status RPC and the event.
   * Version, pid, build stamp and start time are fixed for the process's life;
   * the auth flag is the one field that moves under a running daemon.
   */
  private async daemonStatus(): Promise<DaemonStatus> {
    const authRequired = this.observer.authRequired || (await this.sessions.authRequired());
    const status: DaemonStatus = {
      version: DAEMON_VERSION,
      pid: process.pid,
      buildId: BUILD_ID,
      startedAt: this.startedAt,
    };
    if (authRequired) status.authRequired = true;
    if (this.sessions.codexCatalog !== undefined) status.codex = await this.sessions.codexCatalog.getAvailability();
    const capabilities: NonNullable<DaemonStatus['capabilities']> = {};
    if (this.taskService !== undefined) capabilities.taskTree = { rpcVersion: 1, storeVersion: 1 };
    if (this.jobRegistry !== undefined && this.jobOutput !== undefined) capabilities.detachedJobs = { rpcVersion: 1, storeVersion: 1 };
    capabilities.modelShortlist = { rpcVersion: 1 };
    if (this.copilotInference !== undefined) capabilities.copilotInference = { rpcVersion: 1 };
    status.copilotInference = this.copilotInference === undefined ? disabledCopilotInferenceStatus() : this.copilotInference.status();
    if (Object.keys(capabilities).length) status.capabilities = capabilities;
    return status;
  }

  /** Feature-gated, and deliberately before listen: a corrupt store is inert. */
  private async initializeTaskTree(): Promise<void> {
    if (!this.taskTreeEnabled) return;
    const registry = new TaskRegistry(taskRegistryPath(this.env.stateDir));
    try {
      await registry.load();
    } catch (error) {
      console.error(`task registry unavailable: ${String(error)}`);
      return;
    }
    const service = new TaskService(registry, async (rootSessionId) => {
      const root = await this.findSessionAnywhere(rootSessionId);
      if (root === undefined) throw new RpcError(RpcErrorCodes.SessionNotFound, `session ${rootSessionId} not found`);
      if (root.provider === 'codex') {
        return discoverCodexTasks(rootSessionId, this.taskCodexRequest ?? ((method, params) => this.requestCodex(method, params)));
      }
      return discoverClaudeTasks(rootSessionId, root.transcriptPath);
    });
    service.subscribe((event) => void this.publishTaskEvent(service, event).catch(() => undefined));
    this.taskService = service;
  }

  /** Feature-gated before listening so an unreadable durable store is inert. */
  private async initializeDetachedJobs(): Promise<void> {
    if (!this.detachedJobsEnabled) return;
    const registry = new JobRegistry(this.env.stateDir);
    try {
      await registry.load();
      const manager = new ManagedJobs(this.env.stateDir, registry, {
        supervisorScript: this.supervisorScript,
        validateProvenance: (provenance) => this.validateManagedJobProvenance(provenance),
        onUpdated: (job) => { this.scheduleJobUpdated(job.jobId); this.jobCompletionDelivery?.request(); },
        onOutput: (jobId, projection) => this.onManagedJobOutput(jobId, projection),
      });
      // Reserve every durable supervisor directory, even terminal/orphaned
      // records the manager does not reconnect. The daemon store must never
      // open a supervisor-owned log merely because registry metadata changed.
      const jobsRoot = join(this.env.stateDir, 'jobs');
      try {
        for (const id of readdirSync(jobsRoot, { withFileTypes: true })) {
          if (id.isDirectory() && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id.name)
            && (existsSync(join(jobsRoot, id.name, 'supervisor.json')) || existsSync(join(jobsRoot, id.name, 'supervisor-owner.json'))))
            manager.supervisorOwnedOutput.add(id.name);
        }
      } catch (error: any) { if (error?.code !== 'ENOENT') throw error; }
      this.managedJobs = manager;
      // The manager discovers durable supervisor-owner markers before the
      // daemon store opens anything.  It is the exact exclusion set, so a
      // recovered supervisor remains the sole output writer.
      const output = new JobOutputStore(this.env.stateDir, { excludeJobIds: manager.supervisorOwnedOutput });
      await output.load();
      this.supervisorOwnedOutput = manager.supervisorOwnedOutput;
      this.jobRegistry = registry;
      this.jobOutput = output;
      const adopted = new AdoptedJobs(this.env.stateDir, registry, output, {
        allowedLogRoots: this.adoptedJobLogRoots,
        ...(this.adoptedJobIdentity === undefined ? {} : { identity: this.adoptedJobIdentity }),
        ...(this.adoptedJobPollMs === undefined ? {} : { pollMs: this.adoptedJobPollMs }),
        onUpdated: (job) => this.scheduleJobUpdated(job.jobId),
        onOutput: (jobId, projection) => this.onManagedJobOutput(jobId, projection),
      });
      this.adoptedJobs = adopted;
      const resources = new JobResourceRuntime(this.env.stateDir, registry, output, { observedDrain: (jobId) => adopted.terminalDrainState(jobId) });
      let admissionReady = false;
      try {
        // Reconcile the complete owner/ledger inventory before any capture
        // loop starts. This also makes an old retirement journal recoverable
        // instead of permanently closing admission after a restart.
        await resources.initialize(); this.jobResources = resources;
      } catch (error) {
        // Lifecycle/read/control remains useful; only new writers are closed.
        console.error(`job output admission unavailable: ${error instanceof Error ? error.name : 'unknown error'}`);
      }
      const receipts = new JobDeliveryReceipts(this.env.stateDir, {
        projection: (jobId, sessionId) => this.jobOutputProjection(jobId, sessionId),
        acknowledge: async (request) => { await this.ackJobOutput(request); },
        prepare: async (jobId, sessionId, text) => {
          const prepared = await this.prepareJobSessionMessage(sessionId, text);
          const latest = this.jobRegistry?.get(jobId);
          if (latest?.ownership === 'observed' && latest.stale?.reason === 'store-error') {
            prepared.dispose();
            throw new JobDeliveryReceiptError('Adopted job output became unavailable.', 'OutputUnavailable');
          }
          return prepared;
        },
        validatePrepared: async (jobId) => {
          const latest = this.jobRegistry?.get(jobId);
          if (latest?.ownership === 'observed' && latest.stale?.reason === 'store-error')
            throw new JobDeliveryReceiptError('Adopted job output became unavailable.', 'OutputUnavailable');
        },
        compare: (jobId, left, right) => compareJobCursors(jobId, left, right),
        onResolved: async (receipt) => this.refreshSamplingProjection(receipt),
      });
      // An intent binds the exact durable job record. Replaying an accepted
      // receipt can update sampling metadata, so fence every pending
      // retirement before receipt recovery rather than invalidating that
      // binding behind the coordinator's back.
      this.jobDeliveryReceipts = receipts;
      for (const intent of registry.retirementIntents()) await this.quiesceRetiringJob(intent.jobId);
      // Recovery enumerates only bounded, validated receipt records.  It
      // reconciles accepted effects and metadata; uncertain intents are not
      // returned and therefore cannot be resent during startup.
      for (const receipt of await receipts.recoverable()) if (!this.retiringJobs.has(receipt.jobId)) await receipts.reconcile(receipt.jobId, receipt.sessionId).catch(() => undefined);
      if (this.jobResources !== undefined) {
        const retirement = new JobRetirementService(this.env.stateDir, registry, {
          resource: async (jobId) => this.jobResources ? await this.jobResources.retirementResource(jobId) : undefined,
          currentGrant: async (ownerId) => this.jobResources ? await this.jobResources.ledger.get(ownerId) : undefined,
          quiesce: (jobId) => this.quiesceRetiringJob(jobId),
          retireOwner: (jobId, resource) => this.jobResources?.retireOwner(jobId, resource) ?? Promise.reject(new Error('job resources are unavailable')),
          invalidate: (jobId) => this.invalidateRetiredJob(jobId),
          retireReceipts: (jobId) => receipts.retireJob(jobId),
          deleteQuarantine: (path) => this.deleteRetirementQuarantine(path),
          release: (resource) => this.jobResources?.ledger.release({ grant: resource.grant, proof: { kind: 'retired' } }) ?? Promise.reject(new Error('job resources are unavailable')),
        });
        this.jobRetirement = retirement;
        // Complete bounded durable replay before exposing capture admission.
        await this.runRetirementMaintenance();
        this.terminalGrantTimer = setInterval(() => void resources.maintainTerminalGrants().catch(() => undefined), 30_000); this.terminalGrantTimer.unref?.();
        this.retirementTimer = setInterval(() => void this.runRetirementMaintenance().then(() => this.openJobAdmissionIfRecovered()).catch(() => undefined), 30_000); this.retirementTimer.unref?.();
        // runOne() records deferred proof failures rather than throwing. Do
        // not mistake that for successful replay and hand out new grants.
        if (!registry.retirementIntents().length && !this.hasPendingExternalRetirementState()) {
          manager.setResources(resources.service); adopted.setResources(resources.service);
          admissionReady = true; this.jobAdmissionOpen = true;
        }
      }
      if (this.jobResources !== undefined) {
        await manager.start();
        if (admissionReady) await adopted.start();
      } else {
        await manager.start();
      }
      this.jobCompletionDelivery = new JobCompletionDelivery({
        jobs: () => registry.list().jobs,
        get: (jobId) => registry.get(jobId),
        unavailableReason: (sessionId) => this.completionTargetUnavailable(sessionId),
        outcome: (jobId, sessionId, completionId) => receipts.completionOutcome(jobId, sessionId, completionId),
        deliver: (job, sessionId, completionId) => this.deliverJobSample(job, sessionId, 'Report the detached job outcome and any relevant output.', {}, true, completionId),
        update: async (jobId, completion) => {
          await registry.recordCompletion(jobId, completion);
          this.scheduleJobUpdated(jobId);
        },
      });
      this.jobCompletionDelivery.request();
      return;
    } catch (error) {
      await this.adoptedJobs?.dispose();
      this.adoptedJobs = undefined;
      await this.managedJobs?.dispose();
      this.managedJobs = undefined;
      this.jobRegistry = undefined;
      this.jobOutput = undefined;
      this.jobDeliveryReceipts = undefined;
      if (this.terminalGrantTimer) clearInterval(this.terminalGrantTimer); this.terminalGrantTimer = undefined;
      if (this.retirementTimer) clearInterval(this.retirementTimer); this.retirementTimer = undefined; this.jobRetirement = undefined; this.jobResources = undefined;
      this.supervisorOwnedOutput = new Set();
      // Do not expose a capability or turn an unavailable store into an empty
      // list.  The generic daemon diagnostic intentionally excludes paths,
      // command data, output, and environment values.
      console.error(`detached job stores unavailable: ${error instanceof Error ? error.name : 'unknown error'}`);
      return;
    }
  }

  private requireDetachedJobs(): { registry: JobRegistry; output: JobOutputStore } {
    if (this.jobRegistry === undefined || this.jobOutput === undefined || this.managedJobs === undefined)
      throw new RpcError(RpcErrorCodes.MethodNotFound, 'detached jobs are unavailable');
    return { registry: this.jobRegistry, output: this.jobOutput };
  }
  /** Empty, safe coordinator directories are harmless; every other durable
   * shape remains charged until the expiry coordinator can prove cleanup. */
  private hasPendingExternalRetirementState(): boolean {
    for (const name of ['job-retirement-service', 'job-quarantine']) {
      const path = join(this.env.stateDir, name);
      try { const stat = lstatSync(path); if (!stat.isDirectory() || stat.isSymbolicLink() || readdirSync(path).length !== 0) return true; }
      catch (error: any) { if (error?.code !== 'ENOENT') return true; }
    }
    return false;
  }

  /** Replays at most the retained-job bound per tick. A failed proof remains
   * durable and charged; it never opens admission by being skipped. */
  private runRetirementMaintenance(): Promise<void> {
    if (this.retirementMaintenance) return this.retirementMaintenance;
    this.retirementMaintenance = (async () => {
      const retirement = this.jobRetirement;
      if (!retirement) return;
      for (let count = 0; count < 33; count++) if (!await retirement.runOne()) break;
      await this.jobResources?.maintainTerminalGrants();
    })().finally(() => { this.retirementMaintenance = undefined; });
    return this.retirementMaintenance;
  }

  /** A deferred startup replay is conservative only until its durable state clears. */
  private async openJobAdmissionIfRecovered(): Promise<void> {
    if (this.jobAdmissionOpen || this.jobResources === undefined || this.hasPendingExternalRetirementState() || this.jobRegistry?.retirementIntents().length) return;
    const manager = this.managedJobs; const adopted = this.adoptedJobs;
    if (!manager || !adopted) return;
    manager.setResources(this.jobResources.service); adopted.setResources(this.jobResources.service);
    await adopted.start(); this.jobAdmissionOpen = true;
  }

  private async quiesceRetiringJob(jobId: string): Promise<void> {
    this.retiringJobs.add(jobId);
    await this.jobCompletionDelivery?.quiesceJob(jobId);
    await this.jobDeliveryReceipts?.quiesceJob(jobId);
    await this.managedJobs?.quiesceJob(jobId);
    await this.adoptedJobs?.quiesceJob(jobId);
    await Promise.allSettled([...(this.jobReadActivities.get(jobId) ?? [])]);
  }

  private async invalidateRetiredJob(jobId: string): Promise<void> {
    this.pendingJobUpdates.delete(jobId); this.pendingJobOutput.delete(jobId);
    this.managedOutputEnds.delete(jobId); this.supervisorOwnedOutput.delete(jobId);
    await this.jobOutput?.forget(jobId);
    const registry = this.jobRegistry; if (!registry) throw new Error('job registry is unavailable');
    const revision = registry.list().snapshotRevision;
    for (const connection of this.connections) this.notify(connection, 'job.removed', { jobId, revision });
  }

  private async deleteRetirementQuarantine(path: string): Promise<void> {
    const root = join(this.env.stateDir, 'job-quarantine'); const resolved = resolve(path);
    if (!resolved.startsWith(`${root}${sep}`)) throw new Error('unsafe retirement quarantine path');
    const parent = await lstat(root);
    if (!parent.isDirectory() || parent.isSymbolicLink()) throw new Error('unsafe retirement quarantine directory');
    try {
      const target = await lstat(resolved);
      if (!target.isDirectory() || target.isSymbolicLink()) throw new Error('unsafe retirement quarantine directory');
      await rm(resolved, { recursive: true, force: true, maxRetries: 1 });
    } catch (error: any) { if (error?.code !== 'ENOENT') throw error; }
    const directory = await open(root, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    try { await directory.sync(); } finally { await directory.close(); }
  }

  private assertJobNotRetiring(jobId: string): void {
    if (this.retiringJobs.has(jobId)) throw new RpcError(RpcErrorCodes.JobOutputUnavailable, 'detached job retirement is in progress');
  }

  private trackJobRead<T>(jobId: string, work: () => Promise<T>): Promise<T> {
    this.assertJobNotRetiring(jobId);
    const pending = Promise.resolve().then(work); const set = this.jobReadActivities.get(jobId) ?? new Set<Promise<unknown>>();
    set.add(pending); this.jobReadActivities.set(jobId, set);
    return pending.finally(() => { set.delete(pending); if (set.size === 0) this.jobReadActivities.delete(jobId); });
  }

  private async validateManagedJobProvenance(provenance: import('@sessionplane/protocol').DetachedJobProvenance): Promise<boolean> {
    const task = provenance.task;
    if (task === undefined) return true;
    if (provenance.sessionId !== task.rootSessionId || await this.findSessionAnywhere(task.rootSessionId) === undefined) return false;
    return (await this.taskService?.get(task)) !== undefined;
  }

  private async resolveAdoptionProvenance(value: unknown): Promise<{ provenance: import('@sessionplane/protocol').DetachedJobProvenance; logRoots: string[] }> {
    if (value !== undefined && !plainManagedProvenance(value)) throw new RpcError(RpcErrorCodes.InvalidParams, 'invalid adopted job provenance');
    const supplied = value as { sessionId?: string; turnId?: string; task?: { rootSessionId: string; taskKey: string } } | undefined;
    if (supplied?.task !== undefined && supplied.sessionId !== supplied.task.rootSessionId)
      throw new RpcError(RpcErrorCodes.InvalidParams, 'invalid adopted job task provenance');
    const logRoots = [...this.adoptedJobLogRoots];
    if (supplied?.sessionId !== undefined) {
      const session = await this.findSessionAnywhere(supplied.sessionId);
      if (session === undefined) throw new RpcError(RpcErrorCodes.InvalidParams, 'adopted job provenance session is unavailable');
      logRoots.push(session.project.rootPath);
    }
    if (supplied?.task !== undefined && (await this.taskService?.get(supplied.task)) === undefined)
      throw new RpcError(RpcErrorCodes.InvalidParams, 'adopted job provenance task is unavailable');
    return {
      provenance: { createdBy: 'user', ...(supplied?.sessionId === undefined ? {} : { sessionId: supplied.sessionId }), ...(supplied?.turnId === undefined ? {} : { turnId: supplied.turnId }), ...(supplied?.task === undefined ? {} : { task: supplied.task }) },
      logRoots,
    };
  }

  private async projectedJob(job: import('@sessionplane/protocol').DetachedJob, sessionId?: string): Promise<import('@sessionplane/protocol').DetachedJob> {
    const target = sessionId ?? job.sampling.targetSessionId ?? job.provenance.sessionId;
    try {
      const projection = await this.jobOutputProjection(job.jobId, target);
      return this.withOutputProjection(job, projection);
    } catch (error) {
      // Metadata remains useful after a supervisor output endpoint drops. The
      // managed projection has already withdrawn control authority; an
      // explicit jobs.readOutput still fails closed through its own route.
      if ((error instanceof RpcError && error.code === RpcErrorCodes.JobOutputUnavailable)
        || error instanceof JobSupervisorError || this.supervisorOwnedOutput.has(job.jobId))
        return { ...job, control: { canStop: false, canOpenTerminal: false }, stale: { since: job.updatedAt, reason: 'store-error' } };
      throw error;
    }
  }

  /** A descriptor presence reserves the disk for its verified supervisor.
   * Do not fall back to the daemon store on an unavailable/mismatched endpoint. */
  private async supervisorOutput(jobId: string): Promise<JobSupervisorConnection | undefined> {
    this.assertJobNotRetiring(jobId);
    const descriptor = join(this.env.stateDir, 'jobs', jobId, 'supervisor.json');
    if (!existsSync(descriptor)) {
      if (this.supervisorOwnedOutput.has(jobId))
        throw new RpcError(RpcErrorCodes.JobOutputUnavailable, 'managed job supervisor output is unavailable');
      return undefined;
    }
    this.supervisorOwnedOutput.add(jobId);
    try { return await JobSupervisorConnection.fromDescriptor(descriptor); }
    catch (error) {
      if (error instanceof JobSupervisorError)
        throw new RpcError(RpcErrorCodes.JobOutputUnavailable, 'managed job supervisor output is unavailable');
      throw error;
    }
  }
  private async jobOutputProjection(jobId: string, sessionId?: string): Promise<OutputProjection> {
    return this.trackJobRead(jobId, async () => {
      const supervisor = await this.supervisorOutput(jobId);
      if (supervisor) return await supervisor.projection(jobId, sessionId);
      return this.requireDetachedJobs().output.projection(jobId, sessionId);
    });
  }
  private async readJobOutput(request: import('./job-output-store.js').ReadOutputRequest) {
    return this.trackJobRead(request.jobId, async () => {
      const supervisor = await this.supervisorOutput(request.jobId);
      if (supervisor) return await supervisor.readOutput(request);
      return this.requireDetachedJobs().output.readOutput(request);
    });
  }
  private async readJobOutputTail(request: import('./job-output-store.js').ReadOutputRequest) {
    return this.trackJobRead(request.jobId, async () => {
      const supervisor = await this.supervisorOutput(request.jobId);
      if (supervisor) return await supervisor.readOutputTail(request);
      return this.requireDetachedJobs().output.readOutputTail(request);
    });
  }
  private async ackJobOutput(request: import('./job-output-store.js').AckAgentRequest) {
    return this.trackJobRead(request.jobId, async () => {
      const supervisor = await this.supervisorOutput(request.jobId);
      if (supervisor) return await supervisor.ackAgent(request);
      return this.requireDetachedJobs().output.ackAgent(request);
    });
  }

  private admitJobSample(jobId: string): () => void {
    const now = Date.now();
    for (const [id, at] of this.jobSampleAdmissions) if (now - at >= 1_000) this.jobSampleAdmissions.delete(id);
    while (this.globalSampleAdmissions.length && now - this.globalSampleAdmissions[0]! >= 1_000) this.globalSampleAdmissions.shift();
    if (this.jobSampleAdmissions.has(jobId) || this.globalSampleAdmissions.length >= 4 || this.samplePreparations >= 4)
      throw new RpcError(RpcErrorCodes.JobLimitExceeded, 'manual job sampling rate limit exceeded');
    this.jobSampleAdmissions.set(jobId, now); this.globalSampleAdmissions.push(now); this.samplePreparations++;
    return () => { this.samplePreparations--; };
  }

  private async refreshSamplingProjection(receipt: import('./job-delivery-receipts.js').ResolvedDeliveryMetadata): Promise<void> {
    const registry = this.jobRegistry; if (registry === undefined) throw new Error('registry unavailable');
    const current = registry.get(receipt.jobId);
    // A receipt for an old explicit target must never mutate canonical metadata.
    if (current === undefined || (current.sampling.targetSessionId ?? current.provenance.sessionId) !== receipt.sessionId) return;
    // An ack:false feed proves visible delivery only.  Its reader watermark
    // belongs to the target and remains untouched until explicit acknowledgement.
    if (!receipt.ack) return;
    const projection = await this.jobOutputProjection(receipt.jobId, receipt.sessionId);
    if (compareJobCursors(receipt.jobId, projection.readerCursor, receipt.through) < 0) return;
    await registry.recordSampling(receipt.jobId, {
      sampledCursor: projection.readerCursor,
      lastSampledAt: receipt.resolvedAt, lastSampleResult: receipt.truncation ? 'truncated' : 'ok',
      expectedTargetSessionId: receipt.sessionId,
    });
    this.scheduleJobUpdated(receipt.jobId);
  }

  private completionTargetUnavailable(sessionId: string): string | undefined {
    const runner = this.runners.get(sessionId);
    if (runner === undefined) return 'Waiting for the originating session to be attached.';
    if ((runner.status !== 'idle' && runner.status !== 'error') || this.quotaFailureInFlight.has(sessionId) || this.interruptSends.has(sessionId)) return 'Waiting for the originating session to become idle.';
    return undefined;
  }

  private async deliverJobSample(job: import('@sessionplane/protocol').DetachedJob, sessionId: string, instruction: string, range: { after?: string; before?: string }, ack: boolean, completionId?: string) {
    if (job.ownership === 'observed' && job.stale?.reason === 'store-error')
      throw new RpcError(RpcErrorCodes.JobOutputUnavailable, 'adopted job output is unavailable');
    const receipts = this.jobDeliveryReceipts;
    if (receipts === undefined) throw new RpcError(RpcErrorCodes.JobOutputUnavailable, 'job delivery receipts are unavailable');
    const builder = new JobSampleContextBuilder({
      projection: (jobId, target) => this.jobOutputProjection(jobId, target),
      readOutput: (request) => this.readJobOutput(request),
      readOutputTail: (request) => this.readJobOutputTail(request),
    });
    let releaseAdmission: (() => void) | undefined;
    const delivered = await receipts.deliver({ jobId: job.jobId, sessionId, ...(completionId === undefined ? {} : { purpose: 'completion' as const, completionId }), build: async (projection) => {
      // Automatic scans are serialized and bounded by retained jobs. Manual requests
      // retain their independent RPC rate limit and share the receipt admission fence.
      if (completionId === undefined) releaseAdmission = this.admitJobSample(job.jobId);
      else if (this.completionTargetUnavailable(sessionId) !== undefined) throw new JobDeliveryReceiptError('Completion target is unavailable.', 'Unavailable');
      const latest = this.jobRegistry?.get(job.jobId);
      if (latest?.ownership === 'observed' && latest.stale?.reason === 'store-error')
        throw new RpcError(RpcErrorCodes.JobOutputUnavailable, 'adopted job output is unavailable');
      const built = await builder.build({ job: latest ?? job, completion: completionId !== undefined, targetSessionId: sessionId, projection, instruction, range: { ...(range.after === undefined ? {} : { after: range.after }), ...(range.before === undefined ? {} : { before: range.before }) } });
      return { text: built.text, after: built.after, through: built.through, ack, truncation: built.truncation };
    } }).finally(() => { releaseAdmission?.(); if (completionId === undefined) this.jobCompletionDelivery?.request(); });
    const through = delivered.through;
    const latest = this.jobRegistry?.get(job.jobId) ?? job;
    let projected: OutputProjection;
    try { projected = await this.jobOutputProjection(job.jobId, sessionId); }
    catch { return { accepted: true as const, deliveredThrough: through, queued: false, job: latest }; }
    return { accepted: true as const, deliveredThrough: through, queued: false, job: this.withOutputProjection(latest, projected, sessionId) };
  }

  private withOutputProjection(job: import('@sessionplane/protocol').DetachedJob, projection: OutputProjection, responseTarget?: string) {
    return {
      ...job,
      sampling: { ...job.sampling, sampledCursor: projection.readerCursor, ...(responseTarget === undefined ? {} : { targetSessionId: responseTarget }) },
      output: {
        startCursor: projection.startCursor,
        endCursor: projection.endCursor,
        retainedBytes: projection.retainedBytes,
        unreadBytes: projection.unreadBytes,
        ...(projection.removedUnreadBytes > 0 ? { truncatedBeforeCursor: projection.startCursor } : {}),
        ...(projection.lastOutputAt === undefined ? {} : { lastOutputAt: projection.lastOutputAt }),
      },
    };
  }

  private scheduleJobUpdated(jobId?: string): void {
    if (jobId !== undefined && this.retiringJobs.has(jobId)) return;
    if (jobId !== undefined) this.pendingJobUpdates.add(jobId);
    if (this.jobUpdateFlushScheduled) return;
    this.jobUpdateFlushScheduled = true;
    this.jobUpdateFlushTimer = this.scheduleJobEventFlush(() => void this.flushJobUpdates());
  }

  private onManagedJobOutput(jobId: string, projection: OutputProjection): void {
    if (this.retiringJobs.has(jobId)) return;
    const previous = this.managedOutputEnds.get(jobId) ?? projection.startCursor;
    this.managedOutputEnds.set(jobId, projection.endCursor);
    if (previous !== projection.endCursor) {
      const pending = this.pendingJobOutput.get(jobId);
      this.pendingJobOutput.set(jobId, {
        start: pending?.start ?? previous,
        end: projection.endCursor,
        bytes: cursorDistance(jobId, pending?.start ?? previous, projection.endCursor),
        at: projection.lastOutputAt ?? new Date().toISOString(),
      });
    }
    if (previous !== projection.endCursor) this.scheduleJobUpdated(jobId);
  }

  private async flushJobUpdates(): Promise<void> {
    this.jobUpdateFlushScheduled = false;
    this.jobUpdateFlushTimer = undefined;
    const registry = this.jobRegistry; const outputStore = this.jobOutput;
    const ids = new Set([...this.pendingJobUpdates].filter((jobId) => !this.retiringJobs.has(jobId)));
    const outputs = new Map([...this.pendingJobOutput].filter(([jobId]) => !this.retiringJobs.has(jobId)));
    this.pendingJobUpdates.clear(); this.pendingJobOutput.clear();
    if (registry === undefined || outputStore === undefined) return;
    try {
      // Output capture can be very chatty. Persist only the last projection in
      // this interval, keeping the audit bounded while its revision still
      // fences every visible coalesced invalidation across daemon restarts.
      for (const [jobId, pending] of outputs) {
        const existing = registry.get(jobId); if (existing === undefined) continue;
        if (this.supervisorOwnedOutput.has(jobId)) { ids.add(jobId); continue; }
        let target = pending.target ?? existing.sampling.targetSessionId ?? existing.provenance.sessionId;
        let projection = await outputStore.projection(jobId, target);
        // A sampling target can change while projection I/O is in flight.  Do
        // not persist an old reader's unread state over the new canonical one.
        const current = registry.get(jobId); if (current === undefined) continue;
        const canonical = current.sampling.targetSessionId ?? current.provenance.sessionId;
        if (canonical !== target) { target = canonical; projection = await outputStore.projection(jobId, target); }
        const next = this.withOutputProjection(current, projection).output;
        if (JSON.stringify(current.output) !== JSON.stringify(next)) await registry.recordOutput(jobId, next);
        ids.add(jobId);
      }
      const snapshotRevision = registry.list().snapshotRevision;
      for (const jobId of ids) {
        const job = this.managedJobs?.get(jobId) ?? registry.get(jobId);
        if (job === undefined) continue;
        const projected = await this.projectedJob(job);
        for (const connection of this.connections) this.notify(connection, 'job.updated', { job: projected, revision: snapshotRevision });
      }
      for (const [jobId, output] of outputs) {
        const { target: _target, ...event } = output;
        for (const connection of this.connections) this.notify(connection, 'job.output', { jobId, ...event, revision: snapshotRevision });
      }
    } catch (error) {
      console.error(`detached job event flush failed: ${error instanceof Error ? error.name : 'unknown error'}`);
    }
    if (this.pendingJobUpdates.size || this.pendingJobOutput.size) this.scheduleJobUpdated();
  }

  /**
   * Internal seam for the later supervisor. It is deliberately not an RPC:
   * only daemon-owned process capture may append bytes. Events carry ranges,
   * never output text, and are coalesced with the projection update above.
   */
  async appendDetachedJobOutput(jobId: string, stream: OutputStream, bytes: Uint8Array, at?: string): Promise<string> {
    try {
      this.assertJobNotRetiring(jobId);
      const { registry, output } = this.requireDetachedJobs();
      const existing = registry.get(jobId);
      if (existing === undefined) throw new RpcError(RpcErrorCodes.JobNotFound, 'detached job not found');
      const target = existing.sampling.targetSessionId ?? existing.provenance.sessionId;
      const before = await output.projection(jobId, target);
      const end = await output.append(jobId, stream, bytes, at);
      const prior = before.endCursor;
      const pending = this.pendingJobOutput.get(jobId);
      this.pendingJobOutput.set(jobId, { start: pending?.start ?? prior, end, bytes: (pending?.bytes ?? 0) + bytes.byteLength, at: at ?? new Date().toISOString(), ...(target === undefined ? {} : { target }) });
      this.scheduleJobUpdated(jobId);
      return end;
    } catch (error) { this.mapJobStoreError(error); }
  }

  private mapJobStoreError(error: unknown): never {
    if (error instanceof JobResourceError || error instanceof JobOutputBudgetError) {
      if (error.code === 'CapacityExceeded') throw new RpcError(RpcErrorCodes.JobLimitExceeded, error.message);
      throw new RpcError(RpcErrorCodes.JobOutputUnavailable, error.message);
    }
    if (error instanceof JobRegistryError) {
      if (error.code === 'JobRegistryNotFound') throw new RpcError(RpcErrorCodes.JobNotFound, 'detached job not found');
      if (error.code === 'JobRegistryLimitExceeded') throw new RpcError(RpcErrorCodes.JobLimitExceeded, error.message);
      throw new RpcError(RpcErrorCodes.JobOutputUnavailable, 'detached job store is unavailable');
    }
    if (error instanceof JobOutputStoreError) {
      const code = error.code === 'CursorInvalid' ? RpcErrorCodes.JobCursorInvalid
        : error.code === 'CursorConflict' ? RpcErrorCodes.JobCursorConflict
          : error.code === 'LimitExceeded' ? RpcErrorCodes.JobLimitExceeded
            : error.code === 'Invalid' ? RpcErrorCodes.InvalidParams : RpcErrorCodes.JobOutputUnavailable;
      throw new RpcError(code, error.message);
    }
    if (error instanceof JobSupervisorError) {
      const code = error.code === 'CursorInvalid' ? RpcErrorCodes.JobCursorInvalid
        : error.code === 'CursorConflict' ? RpcErrorCodes.JobCursorConflict
          : error.code === 'LimitExceeded' ? RpcErrorCodes.JobLimitExceeded
            : error.code === 'Invalid' ? RpcErrorCodes.InvalidParams : RpcErrorCodes.JobOutputUnavailable;
      throw new RpcError(code, code === RpcErrorCodes.JobOutputUnavailable ? 'managed job supervisor output is unavailable' : error.message);
    }
    throw error;
  }

  private mapManagedJobError(error: unknown): never {
    if (error instanceof ManagedJobError) {
      const code = error.code === 'Invalid' ? RpcErrorCodes.InvalidParams
        : error.code === 'LimitExceeded' ? RpcErrorCodes.JobLimitExceeded
          : error.code === 'NotFound' ? RpcErrorCodes.JobNotFound
            : error.code === 'NotControllable' ? RpcErrorCodes.JobNotControllable
              : error.code === 'IdentityMismatch' ? RpcErrorCodes.JobIdentityMismatch
                : RpcErrorCodes.JobOutputUnavailable;
      throw new RpcError(code, error.message);
    }
    this.mapJobStoreError(error);
  }

  private mapJobDeliveryError(error: unknown): never {
    if (error instanceof JobDeliveryReceiptError) {
      const code = error.code === 'Conflict' ? RpcErrorCodes.JobStateConflict
        : error.code === 'Unavailable' ? RpcErrorCodes.SamplingTargetUnavailable
          : RpcErrorCodes.JobOutputUnavailable;
      throw new RpcError(code, error.message);
    }
    if (error instanceof JobSessionDeliveryError) {
      throw new RpcError(error.code === 'Ambiguous' ? RpcErrorCodes.JobStateConflict : RpcErrorCodes.SamplingTargetUnavailable, error.message);
    }
    if (error instanceof JobSampleContextError) {
      throw new RpcError(error.code === 'InvalidRange' ? RpcErrorCodes.JobCursorInvalid : RpcErrorCodes.JobOutputUnavailable, error.message);
    }
    this.mapJobStoreError(error);
  }

  private mapAdoptedJobError(error: unknown): never {
    if (error instanceof AdoptedJobError) {
      const code = error.code === 'Invalid' ? RpcErrorCodes.InvalidParams
        : error.code === 'IdentityMismatch' ? RpcErrorCodes.JobIdentityMismatch
          : error.code === 'NotControllable' ? RpcErrorCodes.JobNotControllable
            : error.code === 'LimitExceeded' ? RpcErrorCodes.JobLimitExceeded
            : error.code === 'OutputUnavailable' ? RpcErrorCodes.JobOutputUnavailable
              : RpcErrorCodes.JobOutputUnavailable;
      throw new RpcError(code, error.message);
    }
    this.mapJobStoreError(error);
  }

  private async refreshInterestedTaskRoots(): Promise<void> {
    const service = this.taskService;
    if (service === undefined) return;
    const roots = new Set<string>();
    for (const connection of this.connections) for (const root of connection.taskRoots) roots.add(root);
    await Promise.all([...roots].map(async (root) => { await service.refresh(root).catch(() => undefined); }));
  }

  /** Lifecycle signals only; stream deltas are deliberately not discovery triggers. */
  private refreshTaskRootIfInterested(rootSessionId: string): void {
    const service = this.taskService;
    if (service === undefined || ![...this.connections].some((connection) => connection.taskRoots.has(rootSessionId))) return;
    void service.refresh(rootSessionId).catch(() => undefined);
  }

  private async publishTaskEvent(service: TaskService, event: TaskRegistryEvent): Promise<void> {
    if (event.type === 'removed') {
      const interested = [...this.connections].filter((connection) => connection.taskRoots.has(event.ref.rootSessionId));
      for (const connection of interested) this.notify(connection, 'tasks.removed', { ref: event.ref, revision: event.revision });
      return;
    }
    // Registry events name a ref, but a later transaction may have advanced it;
    // read after its root tail to publish the node and its actual revision.
    const node = await service.get(event.ref);
    if (node === undefined) return;
    const interested = [...this.connections].filter((connection) => connection.taskRoots.has(event.ref.rootSessionId));
    if (interested.length === 0) return;
    for (const connection of interested) this.notify(connection, 'tasks.updated', { node, revision: node.revision });
  }

  private requireTaskService(): TaskService {
    if (this.taskService === undefined) throw new RpcError(RpcErrorCodes.MethodNotFound, 'recursive task tree is unavailable');
    return this.taskService;
  }

  /** Push the daemon's status to every client, on a real change of it. */
  private async broadcastStatus(): Promise<void> {
    if (this.connections.size === 0) return;
    const status = await this.daemonStatus();
    for (const connection of this.connections) {
      this.notify(connection, 'daemon.status', { status });
    }
  }

  /**
   * Keep the newest record a client could be holding for a session. The
   * waiting tick re-renders from here, so anything a client learns by any
   * route has to land here too, not only what went out as session.updated: a
   * sessions.list reply carries a title, an activity timestamp, a diff stat
   * and a context reading just as a push does, and a cache that missed them
   * would have the tick broadcast the older values back over them on every
   * tick for as long as the session stayed blocked. decorate() is the one
   * choke point every client-bound record passes through, so it records here.
   */
  private remember(session: Session): void {
    this.lastPublished.delete(session.sessionId);
    this.lastPublished.set(session.sessionId, session);
    if (this.lastPublished.size > PUBLISHED_CACHE_MAX) {
      const oldest = this.lastPublished.keys().next();
      if (oldest.done !== true) this.lastPublished.delete(oldest.value);
    }
  }

  /**
   * Apply runner/external liveness on top of a cold session record. Every
   * path that publishes a session goes through here, including the ones that
   * already know the status: a runner status event passes its mapped status
   * as statusOverride rather than hand-building a record, so the row a client
   * receives cannot depend on which event produced it.
   *
   * The result is remembered as the newest record a client could hold, since
   * every route to a client — session.updated pushes, the sessions.list reply,
   * the sessions.create and sessions.fork replies — ends here.
   */
  private decorate(session: Session, statusOverride?: SessionStatus): Session {
    const runner = this.runners.get(session.sessionId);
    const external = this.observer.lookup(session.sessionId);
    const attached = runner !== undefined;
    const driverStatus =
      statusOverride ?? (runner === undefined ? undefined : mapRunnerStatus(runner.status));
    let decorated: Session = session;
    if (driverStatus !== undefined) {
      decorated = {
        ...session,
        status: driverStatus,
        liveness: attached ? 'attached' : session.liveness,
        origin: attached ? 'sessionplane' : session.origin ?? 'external',
      };
    } else if (external !== undefined) {
      decorated = {
        ...session,
        status: external.status,
        liveness: 'observed',
        origin: 'external',
      };
    }
    // Nothing live is reporting on this session, and the transcript on disk
    // ended with an assistant message — which is what a session looks like
    // while it waits for a subagent it delegated to. The sidecar being
    // written right now is the one witness that the work is still going, so
    // it speaks for the session as well as for the row it produced; without
    // this the parent reads as finished with a running child under it.
    //
    // Only where nobody better is answering: a runner and a live process file
    // both report the session's own state directly, and either of those is
    // fresher evidence than a file's mtime. And only over the settled
    // statuses — a session already running says so, and one that failed or is
    // waiting on the user is saying something a subagent does not contradict.
    if (
      driverStatus === undefined &&
      external === undefined &&
      SIDECAR_PROMOTABLE_STATUSES.has(decorated.status) &&
      !this.statusDetail.has(session.sessionId) &&
      this.runnerState.get(session.sessionId)?.tasks === undefined &&
      this.coldTasks.hasRunningTasks(session.sessionId)
    ) {
      decorated = { ...decorated, status: 'running' };
    }
    // A session we host reports what it is blocked on through its permission
    // requests; the observer's reason describes sessions driven elsewhere.
    if (!attached && external?.needs !== undefined) {
      decorated = { ...decorated, needs: external.needs };
    } else if (attached && decorated.needs !== undefined) {
      // Adversarial review (B25): knownSession() can now hand this function a
      // previously-published record instead of a fresh disk read, and a disk
      // read never carries `needs` — only an external observation does. A
      // record published while externally observed can therefore arrive here
      // still carrying that `needs`, and without this clause a runner
      // reattaching to the same session would keep re-broadcasting someone
      // else's stale blocked-on reason through every status flap, including
      // 'running'.
      decorated = { ...decorated };
      delete decorated.needs;
    }
    const result = this.withReadState(this.overlay(decorated));
    this.remember(result);
    return result;
  }

  /**
   * Layer runner-reported model/mode/context onto a session record, then
   * rebuild its activity line. Every decorated path funnels through here, so
   * the subtitle always describes the status the client is about to see
   * rather than the cold status the store derived.
   */
  /**
   * Stamp `unread` from the read-state store, tracking when each session last
   * entered needs-input. A transition is only observed when a previous record
   * existed with another status; a session first seen already blocked has no
   * observed time, and the formula falls back to its lastActivityAt.
   */
  private withReadState(session: Session): Session {
    const store = this.readState;
    if (store === undefined) return session;
    const id = session.sessionId;
    if (session.status === 'needs-input') {
      const previous = this.lastPublished.get(id);
      if (!this.needsInputSince.has(id) && previous !== undefined && previous.status !== 'needs-input') {
        this.needsInputSince.set(id, new Date().toISOString());
      }
    } else {
      this.needsInputSince.delete(id);
    }
    const since = this.needsInputSince.get(id);
    const unread = store.isUnread({
      sessionId: id,
      status: session.status,
      lastActivityAt: session.lastActivityAt,
      ...(since === undefined ? {} : { needsInputSince: since }),
    });
    return { ...session, unread };
  }

  private overlay(session: Session): Session {
    const state = this.runnerState.get(session.sessionId);
    let merged: Session = session;
    if (state !== undefined) {
      merged = { ...session };
      if (state.model !== undefined) merged.model = state.model;
      if (state.permissionMode !== undefined) merged.permissionMode = state.permissionMode;
      if (state.contextUsage !== undefined) {
        merged.contextUsage = { ...session.contextUsage, ...state.contextUsage };
      }
    }
    // A runner's own list wins while it is attached: only it knows what is
    // running right now, and only its task ids can be stopped. With no runner
    // reporting, the rows come from the sidecars on disk, so a session that
    // detached — or one SessionPlane merely observes — keeps rows a client can open
    // read-only. Either branch replaces whatever the incoming record carried,
    // which is what keeps a dead runner's list from being broadcast back by
    // the waiting tick.
    //
    // runnerState can outlive detachment: a runner removed from `this.runners`
    // on 'error' or 'exited' is only guarded against its OWN stale events by
    // the epoch check in attach() (isLive()), which is deliberately not tied
    // to `this.runners` membership so a runner that legitimately self-recovers
    // can keep reporting without a fresh attach() call. That means a detached
    // runner can still fire onTasksChanged and recreate runnerState with
    // subagents 'running', with nothing left to clear it again. Trusting
    // runnerState.tasks only while the runner is still in `this.runners`
    // keeps that late report from shadowing ColdTaskCache forever: once the
    // runner is gone, cold-task state (and its periodic recheck) takes back
    // over, so a quiet sidecar still closes out.
    const runnerAttached = this.runners.has(session.sessionId);
    const liveTasks = runnerAttached ? state?.tasks : undefined;
    // Diagnostic: log once per session when a stale runner task list is ignored
    // in favor of cold-task state (runner is detached but runnerState.tasks
    // still exists, likely from a late onTasksChanged event).
    if (!runnerAttached && state?.tasks !== undefined) {
      if (!this.detachedRunnerLogged.has(session.sessionId)) {
        const runningCount = state.tasks.filter((task) => task.state === 'running').length;
        log('warn', `${DETACHED_RUNNER_TASKS_IGNORED}: session=${session.sessionId}, running=${runningCount}`);
        this.detachedRunnerLogged.add(session.sessionId);
      }
    } else {
      // Clear the logged flag when the condition no longer holds.
      this.detachedRunnerLogged.delete(session.sessionId);
    }
    const tasks = liveTasks ?? this.coldTasks.peek(session.sessionId);
    if (tasks !== undefined) {
      if (merged === session) merged = { ...session };
      merged.tasks =
        liveTasks === undefined
          ? tasks
          : tasks.map((task) => ({ ...task, origin: task.origin ?? 'runner' }));
    } else if (merged.tasks !== undefined) {
      if (merged === session) merged = { ...session };
      delete merged.tasks;
    }
    // Why the last run under this daemon died. It outlives the runner that
    // reported it deliberately: an error detaches the runner, after which the
    // status derived from disk is 'unknown', and a client that reconnected
    // then would be back to a colour with no reason behind it. The map is the
    // only source — recomputed on every pass rather than carried along on the
    // record, so a session driven again, or one re-rendered from the published
    // cache by the waiting tick, never keeps showing a dead run's reason.
    const detail = this.statusDetail.get(session.sessionId);
    if (detail !== undefined) {
      if (merged === session) merged = { ...session };
      merged.statusDetail = detail;
    } else if (merged.statusDetail !== undefined) {
      if (merged === session) merged = { ...session };
      delete merged.statusDetail;
    }
    // Which profile is driving, and the switches that got it there. A live
    // chain (this daemon attached the session since it started or last
    // resumed) wins; a session nothing has attached yet since a restart falls
    // back to profileFallbackStore, the disk mirror written on every switch.
    const chain = this.profileChains.get(session.sessionId);
    const chainIndex = this.profileChainIndex.get(session.sessionId);
    const activeEntry = chain !== undefined && chainIndex !== undefined ? chain[chainIndex] : undefined;
    const activeProfileId =
      activeEntry?.profile.id ?? this.soloProfiles.get(session.sessionId)?.profile.id ??
      this.profileFallbackStore.get(session.sessionId)?.activeProfileId;
    if (activeProfileId !== undefined) {
      if (merged === session) merged = { ...session };
      merged.activeProfileId = activeProfileId;
    } else if (merged.activeProfileId !== undefined) {
      if (merged === session) merged = { ...session };
      delete merged.activeProfileId;
    }
    const history = this.profileHistoryEntries.get(session.sessionId);
    if (history !== undefined && history.length > 0) {
      if (merged === session) merged = { ...session };
      // Copied rather than assigned by reference: remember() below caches
      // whatever `merged` ends up holding as lastPublished, and the next
      // fallback switch's `history.push` (handleQuotaFailure) mutates the
      // live array in place. Without the copy that push silently rewrites
      // the array a previous notification already went out referencing.
      merged.profileHistory = [...history];
    } else if (merged.profileHistory !== undefined) {
      if (merged === session) merged = { ...session };
      delete merged.profileHistory;
    }
    // Spend is layered here rather than read from the store because no
    // transcript on disk carries it; see costFor.
    const costUsd = this.costFor(session.sessionId);
    const copilotUsage = this.copilotUsage.get(session.sessionId);
    if (copilotUsage !== undefined) {
      if (merged === session) merged = { ...session };
      merged.copilotUsage = copilotUsage;
    }
    if (costUsd !== undefined) {
      if (merged === session) merged = { ...session };
      merged.costUsd = costUsd;
    }
    return this.withActivity(merged);
  }

  /** Rebuild the activity subtitle for a session whose status may have changed. */
  private withActivity(session: Session): Session {
    const input: ActivityInput = {
      status: session.status,
      projectRoot: session.project.rootPath,
    };
    if (session.needs !== undefined) input.needs = session.needs;
    if (session.diffStat !== undefined) input.diffStat = session.diffStat;
    const lastToolUse = this.sessions.lastToolUse(session.sessionId);
    if (lastToolUse !== undefined) input.lastToolUse = lastToolUse;
    const statusSinceMs = this.statusSinceFor(session.sessionId);
    if (statusSinceMs !== undefined) input.statusSinceMs = statusSinceMs;
    const pending = this.pendingPermissions.get(session.sessionId);
    if (pending !== undefined && pending.size > 0) {
      input.pendingPermissions = { toolNames: [...pending.values()].map(request => request.toolName) };
    }
    const activity = buildActivity(input);
    if (activity === undefined) {
      if (session.activity === undefined) return session;
      const stripped = { ...session };
      delete stripped.activity;
      return stripped;
    }
    return { ...session, activity };
  }

  /** When the session entered its current status: runner first, then observer. */
  private statusSinceFor(sessionId: string): number | undefined {
    const own = this.runnerStatusSince.get(sessionId);
    if (own !== undefined) return own.at;
    return this.observer.lookup(sessionId)?.sinceMs;
  }

  private async decoratedSession(sessionId: string): Promise<Session | undefined> {
    // Deliberately findSessionAnywhere, not knownSession: this path re-derives
    // status from the disk-recorded cold state (done/unknown) and the sidecar
    // promotion decorate() layers on top of it, which is exactly what has to
    // demote a sidecar-promoted 'running' back down once the subagent goes
    // quiet. Answering from lastPublished here would feed the previous
    // 'running' back in forever, since nothing else ever revisits it.
    const session = await this.findSessionAnywhere(sessionId);
    if (session === undefined) return undefined;
    await this.coldTasks.revalidate(session.sessionId, session.transcriptPath);
    return this.decorate(session);
  }

  get clientCount(): number {
    return this.connections.size;
  }

  /** True while any attached runner is mid-turn or waiting on a permission decision. */
  get hasLiveWork(): boolean {
    for (const runner of this.runners.values()) {
      if (BUSY_RUNNER_STATUSES.has(runner.status)) return true;
    }
    return this.managedJobs?.hasLiveWork === true;
  }

  /** True while any attached runner is starting or actively running a turn. */
  get hasRunningWork(): boolean {
    for (const runner of this.runners.values()) {
      if (runner.status === 'starting' || runner.status === 'running') return true;
    }
    return this.managedJobs?.hasRunningWork === true;
  }

  /** True while any attached runner is parked waiting on a permission decision. */
  get hasNeedsInput(): boolean {
    for (const runner of this.runners.values()) {
      if (runner.status === 'needs-input') return true;
    }
    return false;
  }

  /** Idle-exit predicate: a busy daemon has clients attached or live work running. */
  get busy(): boolean {
    return this.connections.size > 0 || this.hasLiveWork;
  }

  async listen(port = 0): Promise<DaemonServerInfo> {
    await this.restoreProfileFallbackStore();
    await this.copilotUsage.load().catch((error: unknown) => {
      log('error', `failed to load ${copilotUsageStorePath(this.env)}: ${String(error)}`);
    });
    await this.restoreModelListStore();
    this.modelShortlists = await loadModelShortlistStore(this.modelShortlistStorePath);
    this.readState = await ReadStateStore.open(readStatePath(this.env));
    // Best-effort catalog fetch for any provider with nothing cached yet
    // (TASK-97 AC #3): never awaited, so a wedged or slow CLI cannot delay
    // this listen() call or fail it -- see fetchMissingModelListsAtStartup.
    // Stashed (not just `void`-discarded) so a test can await it directly.
    this.modelListFetchStartup = this.fetchMissingModelListsAtStartup();
    await this.initializeTaskTree();
    await this.initializeDetachedJobs();
    const http = createServer((req, res) => {
      if (req.url === '/healthz') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, version: DAEMON_VERSION, buildId: BUILD_ID }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    const wss = new WebSocketServer({ noServer: true });

    http.on('upgrade', (req, socket, head) => {
      if (!this.authorized(req)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
      if (pathname !== '/rpc') {
        socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => this.onConnection(ws));
    });

    await new Promise<void>((resolve, reject) => {
      http.once('error', reject);
      http.listen(port, '127.0.0.1', () => resolve());
    });
    this.http = http;
    this.wss = wss;
    this.waitingRefreshTimer = setInterval(
      () => void this.refreshWaitingSessions(),
      this.waitingRefreshMs,
    );
    this.waitingRefreshTimer.unref?.();
    if (this.taskService !== undefined) {
      this.taskRefreshTimer = setInterval(() => void this.refreshInterestedTaskRoots(), this.taskRefreshMs);
      this.taskRefreshTimer.unref?.();
    }
    await this.observer.start();
    const address = http.address();
    if (address === null || typeof address === 'string') {
      throw new Error('daemon: could not determine listen port');
    }
    return { port: address.port, token: this.token };
  }

  private authorized(req: IncomingMessage): boolean {
    const header = req.headers['authorization'];
    if (typeof header === 'string' && header === `Bearer ${this.token}`) return true;
    // Browsers cannot set WS headers; accept the token via query param too.
    const url = new URL(req.url ?? '/', 'http://localhost');
    return url.searchParams.get('token') === this.token;
  }

  private onConnection(socket: WebSocket): void {
    const connection: Connection = {
      socket,
      seq: 0,
      subscriptions: new Map(),
      search: undefined,
      taskRoots: new Set(),
    };
    this.connections.add(connection);
    socket.on('message', (data) => void this.onMessage(connection, data));
    socket.on('close', () => {
      const unsubscribedSessions = [...connection.subscriptions.keys()];
      for (const unsubscribe of connection.subscriptions.values()) unsubscribe();
      connection.subscriptions.clear();
      // Nobody is left to receive the answer; stop scanning for it.
      connection.search?.abort();
      connection.search = undefined;
      connection.taskRoots.clear();
      this.connections.delete(connection);
      for (const sessionId of unsubscribedSessions) this.idleRelease.evaluate(sessionId);
      this.reapFeeds();
    });
  }

  private notify<E extends EventName>(connection: Connection, method: E, params: EventMap[E]): void {
    if (connection.socket.readyState !== WebSocket.OPEN) return;
    connection.seq += 1;
    connection.socket.send(
      JSON.stringify({ jsonrpc: '2.0', method, params: { ...params, seq: connection.seq } }),
    );
  }

  private async onMessage(connection: Connection, data: unknown): Promise<void> {
    let request: JsonRpcRequest;
    try {
      request = JSON.parse(String(data)) as JsonRpcRequest;
    } catch {
      this.sendError(connection, null, RpcErrorCodes.ParseError, 'invalid JSON');
      return;
    }
    if (request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
      this.sendError(connection, request.id ?? null, RpcErrorCodes.InvalidRequest, 'not JSON-RPC 2.0');
      return;
    }
    try {
      const result = await this.dispatch(connection, request.method, request.params ?? {});
      this.sendReply(connection, { jsonrpc: '2.0', id: request.id, result });
    } catch (error) {
      const known = error instanceof RpcError ? error : undefined;
      this.sendError(
        connection,
        request.id,
        known?.code ?? RpcErrorCodes.InternalError,
        known?.message ?? String(error),
        known?.data,
      );
    }
  }

  /**
   * Guarded send shared by success replies and errors: dispatch is async, so
   * the socket can already be closing (client disconnect mid-request) by the
   * time a reply is ready. Sending on a closed socket makes ws emit an
   * unhandled 'error' instead of just dropping the write.
   */
  private sendReply(connection: Connection, payload: unknown): void {
    if (connection.socket.readyState !== WebSocket.OPEN) return;
    connection.socket.send(JSON.stringify(payload));
  }

  private sendError(
    connection: Connection,
    id: number | string | null,
    code: number,
    message: string,
    data?: unknown,
  ): void {
    this.sendReply(connection, { jsonrpc: '2.0', id, error: { code, message, ...(data === undefined ? {} : { data }) } });
  }

  /** Codex native commands never travel as ordinary model prompts. */
  private rejectRawCodexSlashCommand(session: Session | undefined, text: string): void {
    if (session?.provider === 'codex' && text.trimStart().startsWith('/')) {
      throw new RpcError(
        RpcErrorCodes.InvalidRequest,
        'Codex slash commands must be submitted through a supported session command',
      );
    }
  }

  private async dispatch(
    connection: Connection,
    method: string,
    params: unknown,
  ): Promise<unknown> {
    switch (method as RpcMethod) {
      case 'daemon.status':
        return this.daemonStatus();
      case 'daemon.shutdown': {
        const p = params as RpcRequestMap['daemon.shutdown']['params'];
        if (p.whenIdle === true) {
          this.onRetireWhenIdle?.();
          return { ok: true };
        }
        if (p.force !== true && this.hasLiveWork) {
          throw new RpcError(
            RpcErrorCodes.DaemonBusy,
            'daemon has live work; pass force to shut down anyway',
          );
        }
        // Reply first: the hook closes every socket, so the response has to be
        // on the wire before the teardown runs.
        const hook = this.onShutdownRequested;
        if (hook !== undefined) {
          const forced = p.force === true;
          this.scheduleTeardown(() => {
            // A concurrent sessions.resume can register a runner between the
            // reply above and this deferred teardown; re-check here so a
            // non-forced shutdown never kills work that started after it was
            // approved. The reply already said ok, so there is nothing left
            // to do but log the abort and leave the daemon running.
            if (!forced && this.hasLiveWork) {
              console.error('daemon.shutdown rpc: aborted, live work appeared before teardown');
              return;
            }
            hook('daemon.shutdown rpc');
          });
        }
        return { ok: true };
      }
      case 'projects.list':
        return this.sessions.listProjects();
      case 'jobs.list': {
        const p = params as RpcRequestMap['jobs.list']['params'];
        if (!p || (p.states !== undefined && (!Array.isArray(p.states) || p.states.some((state) => !['starting', 'running', 'stopping', 'exited', 'failed', 'stopped', 'lost', 'unknown'].includes(state)))) || (p.sessionId !== undefined && (typeof p.sessionId !== 'string' || !p.sessionId || p.sessionId.length > 512)) || (p.includeTerminal !== undefined && typeof p.includeTerminal !== 'boolean'))
          throw new RpcError(RpcErrorCodes.InvalidParams, 'invalid detached job list filter');
        try {
          this.requireDetachedJobs();
          const listed = this.managedJobs!.list();
          const terminal = new Set(['exited', 'failed', 'stopped', 'lost']);
          const filtered = listed.jobs.filter((job) =>
            (p.states === undefined || p.states.includes(job.state))
            && (p.sessionId === undefined || job.provenance.sessionId === p.sessionId)
            && (p.includeTerminal === true || !terminal.has(job.state)),
          );
          if (filtered.length > 32)
            throw new RpcError(RpcErrorCodes.JobLimitExceeded, 'detached job list exceeds the 32-job read limit');
          const jobs = await Promise.all(filtered.map((job) => this.projectedJob(job, p.sessionId)));
          return { jobs, snapshotRevision: listed.snapshotRevision };
        } catch (error) { this.mapJobStoreError(error); }
      }
      case 'jobs.get': {
        const p = params as RpcRequestMap['jobs.get']['params'];
        if (!p || typeof p.jobId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(p.jobId))
          throw new RpcError(RpcErrorCodes.InvalidParams, 'invalid detached job id');
        try {
          this.requireDetachedJobs();
          const job = this.managedJobs!.get(p.jobId);
          if (job === undefined) throw new RpcError(RpcErrorCodes.JobNotFound, 'detached job not found');
          return { job: await this.projectedJob(job) };
        } catch (error) { this.mapJobStoreError(error); }
      }
      case 'jobs.spawn': {
        const p = params as RpcRequestMap['jobs.spawn']['params'];
        if (!p || (p.kind !== 'shell' && p.kind !== 'watcher') || !p.command || typeof p.command !== 'object'
          || typeof p.command.executable !== 'string' || typeof p.cwd !== 'string'
          || (p.label !== undefined && typeof p.label !== 'string')
          || (p.deliverOnExit !== undefined && typeof p.deliverOnExit !== 'boolean')
          || (p.command.args !== undefined && (!Array.isArray(p.command.args) || p.command.args.some((arg) => typeof arg !== 'string'))))
          throw new RpcError(RpcErrorCodes.InvalidParams, 'invalid managed job spawn request');
        try {
          this.requireDetachedJobs();
          const provenance = p.provenance;
          if (provenance !== undefined && (!plainManagedProvenance(provenance)
            || (provenance.task !== undefined && provenance.sessionId !== provenance.task.rootSessionId)))
            throw new RpcError(RpcErrorCodes.InvalidParams, 'invalid managed job provenance');
          return { job: await this.managedJobs!.spawn({
            kind: p.kind,
            ...(p.label === undefined ? {} : { label: p.label }),
            command: { executable: p.command.executable, ...(p.command.args === undefined ? {} : { args: p.command.args }), ...(p.command.shell === undefined ? {} : { shell: p.command.shell }) },
            cwd: p.cwd,
            ...(p.deliverOnExit === undefined ? {} : { deliverOnExit: p.deliverOnExit }),
            ...(p.env === undefined ? {} : { env: p.env }),
            provenance: { createdBy: 'agent', ...(provenance?.sessionId === undefined ? {} : { sessionId: provenance.sessionId }), ...(provenance?.turnId === undefined ? {} : { turnId: provenance.turnId }), ...(provenance?.task === undefined ? {} : { task: provenance.task }) },
          }) };
        } catch (error) { this.mapManagedJobError(error); }
      }
      case 'jobs.stop': {
        const p = params as RpcRequestMap['jobs.stop']['params'];
        if (!p || typeof p.jobId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(p.jobId)
          || (p.force !== undefined && typeof p.force !== 'boolean')
          || (p.expectedProcStart !== undefined && (typeof p.expectedProcStart !== 'string' || !p.expectedProcStart)))
          throw new RpcError(RpcErrorCodes.InvalidParams, 'invalid managed job stop request');
        try {
          this.requireDetachedJobs();
          return { accepted: true, job: await this.managedJobs!.stop(p.jobId, p) };
        } catch (error) { this.mapManagedJobError(error); }
      }
      case 'jobs.adopt': {
        const p = params as RpcRequestMap['jobs.adopt']['params'];
        if (!p || !Number.isSafeInteger(p.pid) || p.pid < 1
          || (p.procStart !== undefined && (typeof p.procStart !== 'string' || !p.procStart || p.procStart.length > 512))
          || (p.label !== undefined && (typeof p.label !== 'string' || p.label.length > 512))
          || (p.logPath !== undefined && (typeof p.logPath !== 'string' || !p.logPath || p.logPath.length > 4096 || p.logPath.includes('\0'))))
          throw new RpcError(RpcErrorCodes.InvalidParams, 'invalid adopted job request');
        try {
          this.requireDetachedJobs();
          const adoption = await this.resolveAdoptionProvenance(p.provenance);
          return { job: await this.adoptedJobs!.adopt({
            pid: p.pid,
            ...(p.procStart === undefined ? {} : { procStart: p.procStart }),
            ...(p.label === undefined ? {} : { label: p.label }),
            ...(p.logPath === undefined ? {} : { logPath: p.logPath }),
            provenance: adoption.provenance,
            allowedLogRoots: adoption.logRoots,
          }) };
        } catch (error) { this.mapAdoptedJobError(error); }
      }
      case 'jobs.readOutput': {
        const p = params as RpcRequestMap['jobs.readOutput']['params'];
        if (!p || typeof p.jobId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(p.jobId) || (p.after !== undefined && (typeof p.after !== 'string' || !p.after)) || (p.before !== undefined && (typeof p.before !== 'string' || !p.before)) || (p.maxBytes !== undefined && (!Number.isSafeInteger(p.maxBytes) || p.maxBytes < 1)) || (p.maxLines !== undefined && (!Number.isSafeInteger(p.maxLines) || p.maxLines < 1)))
          throw new RpcError(RpcErrorCodes.InvalidParams, 'invalid detached job output request');
        try {
          const { registry } = this.requireDetachedJobs();
          const existing = registry.get(p.jobId);
          if (existing === undefined) throw new RpcError(RpcErrorCodes.JobNotFound, 'detached job not found');
          if (existing.ownership === 'observed' && existing.stale?.reason === 'store-error')
            throw new RpcError(RpcErrorCodes.JobOutputUnavailable, 'adopted job output is unavailable');
          const read = await this.readJobOutput(p);
          const { removedUnread: _removedUnread, ...result } = read;
          return result;
        } catch (error) { this.mapJobStoreError(error); }
      }
      case 'jobs.setSampling': {
        const p = params as RpcRequestMap['jobs.setSampling']['params'];
        if (!p || typeof p.jobId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(p.jobId)
          || (p.mode !== 'off' && p.mode !== 'manual' && p.mode !== 'periodic')
          || (p.targetSessionId !== undefined && (typeof p.targetSessionId !== 'string' || !p.targetSessionId || p.targetSessionId.length > 512))
          || (p.intervalMs !== undefined && (!Number.isSafeInteger(p.intervalMs) || p.intervalMs < 1)))
          throw new RpcError(RpcErrorCodes.InvalidParams, 'invalid detached job sampling request');
        if (p.mode === 'periodic') throw new RpcError(RpcErrorCodes.InvalidParams, 'periodic detached job sampling is unavailable');
        if (p.intervalMs !== undefined) throw new RpcError(RpcErrorCodes.InvalidParams, 'manual and off sampling have no interval');
        try {
          const { registry } = this.requireDetachedJobs(); const existing = registry.get(p.jobId);
          if (existing === undefined) throw new RpcError(RpcErrorCodes.JobNotFound, 'detached job not found');
          const target = p.targetSessionId ?? existing.sampling.targetSessionId ?? existing.provenance.sessionId;
          const projection = await this.jobOutputProjection(p.jobId, target);
          const changed = await registry.recordSampling(p.jobId, { mode: p.mode, ...(p.targetSessionId === undefined ? {} : { targetSessionId: p.targetSessionId }), sampledCursor: projection.readerCursor });
          this.scheduleJobUpdated(p.jobId);
          return { job: this.withOutputProjection(changed, projection) };
        } catch (error) { this.mapJobStoreError(error); }
      }
      case 'jobs.sample': {
        const p = params as RpcRequestMap['jobs.sample']['params'];
        if (!p || typeof p.jobId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(p.jobId)
          || (p.targetSessionId !== undefined && (typeof p.targetSessionId !== 'string' || !p.targetSessionId || p.targetSessionId.length > 512))
          || (p.instruction !== undefined && (typeof p.instruction !== 'string' || !p.instruction || p.instruction.length > 16 * 1024))
          || (p.through !== undefined && (typeof p.through !== 'string' || !p.through || p.through.length > 512)))
          throw new RpcError(RpcErrorCodes.InvalidParams, 'invalid manual job sample request');
        try {
          const { registry } = this.requireDetachedJobs(); const job = registry.get(p.jobId);
          if (job === undefined) throw new RpcError(RpcErrorCodes.JobNotFound, 'detached job not found');
          const target = p.targetSessionId ?? job.sampling.targetSessionId ?? job.provenance.sessionId;
          if (target === undefined) throw new RpcError(RpcErrorCodes.SessionNotFound, 'job sampling target is unavailable');
          return await this.deliverJobSample(job, target, p.instruction ?? 'Summarize the detached job output.', p.through === undefined ? {} : { before: p.through }, true);
        } catch (error) { this.mapJobDeliveryError(error); }
      }
      case 'jobs.feedToSession': {
        const p = params as RpcRequestMap['jobs.feedToSession']['params'];
        if (!p || typeof p.jobId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(p.jobId) || typeof p.sessionId !== 'string' || !p.sessionId || p.sessionId.length > 512
          || (p.after !== undefined && (typeof p.after !== 'string' || !p.after || p.after.length > 512)) || (p.through !== undefined && (typeof p.through !== 'string' || !p.through || p.through.length > 512))
          || (p.instruction !== undefined && (typeof p.instruction !== 'string' || !p.instruction || p.instruction.length > 16 * 1024)) || (p.ack !== undefined && typeof p.ack !== 'boolean'))
          throw new RpcError(RpcErrorCodes.InvalidParams, 'invalid detached job feed request');
        try {
          const { registry } = this.requireDetachedJobs(); const job = registry.get(p.jobId);
          if (job === undefined) throw new RpcError(RpcErrorCodes.JobNotFound, 'detached job not found');
          return await this.deliverJobSample(job, p.sessionId, p.instruction ?? 'Summarize the detached job output.', { ...(p.after === undefined ? {} : { after: p.after }), ...(p.through === undefined ? {} : { before: p.through }) }, p.ack !== false);
        } catch (error) { this.mapJobDeliveryError(error); }
      }
      case 'jobs.ackOutput': {
        const p = params as RpcRequestMap['jobs.ackOutput']['params'];
        if (!p || typeof p.jobId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(p.jobId) || !p.reader || p.reader.kind !== 'agent' || typeof p.reader.sessionId !== 'string' || !p.reader.sessionId || p.reader.sessionId.length > 512 || typeof p.through !== 'string' || !p.through || (p.expectedPrevious !== undefined && (typeof p.expectedPrevious !== 'string' || !p.expectedPrevious)))
          throw new RpcError(RpcErrorCodes.InvalidParams, 'invalid detached job acknowledgement');
        try {
          const { registry } = this.requireDetachedJobs();
          const existing = registry.get(p.jobId);
          if (existing === undefined) throw new RpcError(RpcErrorCodes.JobNotFound, 'detached job not found');
          const receipts = this.jobDeliveryReceipts;
          if (receipts === undefined) throw new RpcError(RpcErrorCodes.JobOutputUnavailable, 'job delivery receipts are unavailable');
          await receipts.acknowledgeExplicit({ jobId: p.jobId, sessionId: p.reader.sessionId, through: p.through, ...(p.expectedPrevious === undefined ? {} : { expectedPrevious: p.expectedPrevious }) });
          const projected = await this.jobOutputProjection(p.jobId, p.reader.sessionId);
          const canonicalReader = existing.sampling.targetSessionId ?? existing.provenance.sessionId;
          // A different agent's watermark is private reader state. It must not
          // overwrite the job's durable default projection or create a global
          // update that makes another client look caught up.
          if (p.reader.sessionId !== canonicalReader) return { job: this.withOutputProjection(existing, projected) };
          const job = await registry.recordOutput(p.jobId, this.withOutputProjection(existing, projected).output);
          this.scheduleJobUpdated(p.jobId);
          return { job: this.withOutputProjection(job, projected) };
        } catch (error) { this.mapJobDeliveryError(error); }
      }
      case 'sessions.list': {
        const p = params as RpcRequestMap['sessions.list']['params'];
        // Until the listing reports otherwise, assume Codex is incomplete so a
        // listing that never reports cannot cause Codex records to be pruned.
        let incompleteProviders: ReadonlySet<AgentProvider> = new Set<AgentProvider>(['codex']);
        const sessions = await this.sessions.listSessions(p.projectPath, (providers) => {
          incompleteProviders = providers;
        });
        const known = new Set(sessions.map((s) => s.sessionId));
        for (const session of this.created.values()) {
          if (known.has(session.sessionId)) continue;
          if (p.projectPath !== undefined && session.project.rootPath !== p.projectPath) continue;
          sessions.push(session);
        }
        // One stat per session here, and a readdir only for the ones whose
        // sidecar directory moved since the last pass.
        await Promise.all(
          sessions.map((s) => this.coldTasks.revalidate(s.sessionId, s.transcriptPath)),
        );
        if (p.projectPath === undefined && this.readState !== undefined) {
          const pruned = this.readState.prune(new Set(sessions.map((s) => s.sessionId)), incompleteProviders);
          if (pruned.length > 0) await this.readState.flush().catch((error: unknown) => log('error', `failed to write read state: ${String(error)}`));
        }
        return sessions.map((s) => this.decorate(s));
      }
      case 'sessions.markRead': {
        const p = params as RpcRequestMap['sessions.markRead']['params'];
        const store = this.readState;
        if (store === undefined) throw new RpcError(RpcErrorCodes.InvalidParams, 'read state unavailable');
        const found: Session[] = [];
        for (const sessionId of p.sessionIds) {
          const session = await this.findSessionAnywhere(sessionId);
          if (session !== undefined) found.push(session);
        }
        const changed = store.mark(found, p.read);
        if (changed.length > 0) {
          await store.flush();
          for (const sessionId of changed) await this.pushSessionUpdate(sessionId);
        }
        return { ok: true };
      }
      case 'sessions.subscribe': {
        const p = params as RpcRequestMap['sessions.subscribe']['params'];
        return this.subscribe(connection, p.sessionId, p.tail);
      }
      case 'sessions.permissionProfiles': {
        const p = params as RpcRequestMap['sessions.permissionProfiles']['params'];
        const session = await this.findSessionAnywhere(p.sessionId);
        if (!session) throw new RpcError(RpcErrorCodes.SessionNotFound, 'session not found');
        if (session.provider !== 'codex') return {data: [], nextCursor: null};
        return this.requestCodex('permissionProfile/list', p.cursor === undefined ? {} : {cursor: p.cursor});
      }
      case 'sessions.loadEarlier': {
        const p = params as RpcRequestMap['sessions.loadEarlier']['params'];
        return this.loadEarlier(p);
      }
      case 'sessions.unsubscribe': {
        const p = params as RpcRequestMap['sessions.unsubscribe']['params'];
        connection.subscriptions.get(p.sessionId)?.();
        connection.subscriptions.delete(p.sessionId);
        this.reapFeeds();
        this.idleRelease.evaluate(p.sessionId);
        return { ok: true };
      }
      case 'sessions.resume': {
        const p = params as RpcRequestMap['sessions.resume']['params'];
        return this.resume(p.sessionId, p);
      }
      case 'sessions.create': {
        const p = params as RpcRequestMap['sessions.create']['params'];
        const created = await this.create(p);
        if (p.model !== undefined) this.recordRecentModel(p.provider ?? 'claude', p.profile?.id, p.model);
        return created;
      }
      case 'sessions.fork': {
        const p = params as RpcRequestMap['sessions.fork']['params'];
        return this.fork(p);
      }
      case 'sessions.send': {
        const p = params as RpcRequestMap['sessions.send']['params'];
        traceRpcEntered('sessions.send', p.sessionId, p.clientMessageId);
        // The prose is a string or the request is malformed; a runner that
        // inspects it (an attachment-only turn carries no text block) would
        // otherwise fail with a TypeError reported as an internal error.
        if (typeof p.text !== 'string') {
          throw new RpcError(RpcErrorCodes.InvalidParams, 'text must be a string');
        }
        const target = await this.findSessionAnywhere(p.sessionId);
        this.rejectRawCodexSlashCommand(target, p.text);
        // Validate before the runner lookup so a client learns its attachment
        // is bad whether or not the session happens to be attached, and gets
        // the same answer either way.
        let validated: ValidatedAttachments | undefined;
        if (p.attachments !== undefined && p.attachments !== null) {
          if (!Array.isArray(p.attachments)) {
            throw new RpcError(RpcErrorCodes.InvalidParams, 'attachments must be an array');
          }
          try {
            if (target?.provider === 'codex' && p.attachments.some(a => a.kind === 'pdf' || a.kind === 'text')) {
              throw new AttachmentError('Codex does not support PDF or text-file attachments');
            }
            validated = validateAttachments(p.attachments);
          } catch (error) {
            if (error instanceof AttachmentError) {
              throw new RpcError(RpcErrorCodes.InvalidParams, error.message);
            }
            throw error;
          }
          // An empty array is the same turn as no attachments at all, and
          // reports no estimate rather than an estimate of zero.
          if (validated.blocks.length === 0) validated = undefined;
        }
        if (p.nativeInputs !== undefined) {
          if (target?.provider !== 'codex') throw new RpcError(RpcErrorCodes.InvalidParams, 'Native references require a Codex session');
          try {
            const blocks = validateCodexNativeInputs(p.nativeInputs);
            if (blocks.length) {
              validated ??= {blocks: [], estimate: {tokens: 0, partial: true}};
              validated.blocks.push(...blocks);
              validated.estimate.partial = true;
            }
          } catch (error) { throw new RpcError(RpcErrorCodes.InvalidParams, String(error)); }
        }
        const entry = {
          text: p.text,
          ...(validated !== undefined ? { attachments: validated.blocks } : {}),
          ...(p.clientMessageId !== undefined ? { clientMessageId: p.clientMessageId } : {}),
        };
        // A quota switch or a manual profiles.set switch (including one to no
        // profile at all) removes the old runner before the new one is ready
        // to receive input, and for a window after that keeps handleQuotaFailure's
        // own replay send unissued while the new runner is already reachable
        // through `this.runners`. A send arriving in either window must be
        // queued rather than rejected (it would otherwise be dropped outright
        // by the runner === undefined check below) or sent straight through
        // (it would otherwise land on the new runner ahead of the still-unsent
        // replay, reordering it). Gated on quotaFailureInFlight alone, not
        // also on profileChains: a manual switch to no profile clears the
        // chain (applyProfileChain) before switchProfile even starts, so a
        // chain-presence check here would miss exactly that switch's own
        // in-flight window.
        if (this.quotaFailureInFlight.has(p.sessionId)) {
          this.queueSendDuringSwitch(p.sessionId, entry);
          return validated === undefined ? { ok: true } : { ok: true, attachedTokens: validated.estimate };
        }
        const runner = this.runners.get(p.sessionId);
        if (runner === undefined) {
          throw new RpcError(RpcErrorCodes.NotAttached, `session ${p.sessionId} has no runner; resume first`);
        }
        // Remembered only for a session with a fallback chain: a quota
        // failure mid-turn detaches the runner that was carrying it, and
        // this is what handleQuotaFailure replays once the next profile is
        // attached. A session with no chain configured pays nothing here.
        if (this.profileChains.has(p.sessionId)) {
          this.bufferedTurns.set(p.sessionId, entry);
        }
        traceRunnerSend('sessions.send', p.sessionId, p.clientMessageId);
        runner.send(p.text, validated?.blocks);
        return validated === undefined ? { ok: true } : { ok: true, attachedTokens: validated.estimate };
      }
      case 'sessions.command': {
        const p = params as RpcRequestMap['sessions.command']['params'];
        if (!p || typeof p.sessionId !== 'string' || p.sessionId.length === 0 ||
            (p.command !== 'compact' && p.command !== 'rename')) {
          throw new RpcError(RpcErrorCodes.InvalidParams, 'unsupported session command');
        }
        if (p.command === 'rename' && p.name !== undefined && typeof p.name !== 'string') {
          throw new RpcError(RpcErrorCodes.InvalidParams, 'rename name must be a string when supplied');
        }
        const target = await this.findSessionAnywhere(p.sessionId);
        if (target?.provider !== 'codex') {
          throw new RpcError(RpcErrorCodes.InvalidRequest, `${p.command} is available only for attached Codex sessions`);
        }
        const runner = this.runners.get(p.sessionId);
        if (runner === undefined) {
          throw new RpcError(RpcErrorCodes.NotAttached, `session ${p.sessionId} has no runner; resume first`);
        }
        if (runner.status !== 'idle' && runner.status !== 'error') {
          throw new RpcError(RpcErrorCodes.InvalidRequest, `session ${p.sessionId} is busy`);
        }
        if (p.command === 'rename') {
          if (runner.rename === undefined) {
            throw new RpcError(RpcErrorCodes.InvalidRequest, 'this Codex runner does not support renaming');
          }
          await runner.rename(p.name?.trim() || undefined);
          return { ok: true };
        }
        if (runner.compact === undefined) {
          throw new RpcError(RpcErrorCodes.InvalidRequest, 'this Codex runner does not support compaction');
        }
        await runner.compact();
        return { ok: true };
      }
      case 'sessions.interrupt': {
        const p = params as RpcRequestMap['sessions.interrupt']['params'];
        // Mid-switch, checked the same way and as early as sessions.send's
        // own queue branch above (a runner can already be registered here
        // but not yet started — gated behind attach()'s own await — so this
        // must not wait for the runner-lookup below to come up empty).
        // Cancelling must be at least as available as sending: erroring here
        // would tell a user who just asked to stop that there is nothing to
        // stop, when in fact a switch and a replay are about to happen
        // without them. Chosen semantics: interrupting mid-switch abandons
        // the switch's own replay/queue rather than letting it land — the
        // replacement runner still gets attached (there is no way to stop
        // that once under way) but is interrupted the instant it does,
        // instead of resuming a turn the user just asked to cancel. Gated on
        // quotaFailureInFlight alone (see the same note on sessions.send
        // above) so a manual switch to no profile is covered too.
        if (this.quotaFailureInFlight.has(p.sessionId)) {
          this.pendingSendsDuringSwitch.delete(p.sessionId);
          this.abandonedSwitches.add(p.sessionId);
          return { ok: true };
        }
        const runner = this.runners.get(p.sessionId);
        if (runner === undefined) {
          throw new RpcError(RpcErrorCodes.NotAttached, `session ${p.sessionId} has no runner`);
        }
        await runner.interrupt();
        return { ok: true };
      }
      case 'sessions.interruptAndSend': {
        const p = params as RpcRequestMap['sessions.interruptAndSend']['params'];
        traceRpcEntered('sessions.interruptAndSend', p.sessionId, p.clientMessageId);
        if (typeof p.text !== 'string') throw new RpcError(RpcErrorCodes.InvalidParams, 'text must be a string');
        const target = await this.findSessionAnywhere(p.sessionId);
        this.rejectRawCodexSlashCommand(target, p.text);
        let validated: ValidatedAttachments | undefined;
        if (p.attachments !== undefined && p.attachments !== null) {
          if (!Array.isArray(p.attachments)) throw new RpcError(RpcErrorCodes.InvalidParams, 'attachments must be an array');
          try {
            if (target?.provider === 'codex' && p.attachments.some(a => a.kind === 'pdf' || a.kind === 'text')) {
              throw new AttachmentError('Codex does not support PDF or text-file attachments');
            }
            validated = validateAttachments(p.attachments);
          } catch (error) {
            if (error instanceof AttachmentError) throw new RpcError(RpcErrorCodes.InvalidParams, error.message);
            throw error;
          }
          if (validated.blocks.length === 0) validated = undefined;
        }
        if (this.interruptSends.has(p.sessionId)) {
          throw new RpcError(RpcErrorCodes.InvalidRequest, 'an interrupt-and-send is already pending');
        }
        const runner = this.runners.get(p.sessionId);
        if (runner === undefined) throw new RpcError(RpcErrorCodes.NotAttached, `session ${p.sessionId} has no runner; resume first`);
        // A stale UI can offer the control just after the prior turn yielded,
        // or the session merely looks busy because a background task is
        // still running with no turn left to interrupt (design 6.2
        // increment C). Either way there is nothing to interrupt; deliver
        // normally. `turnActive` reads the runner's raw turn state where it
        // reports one; a runner (or test fake) that omits the field falls
        // back to the old status-based check.
        const turnActive = runner.turnActive ?? (runner.status !== 'idle');
        if (!turnActive) {
          const entry = {
            text: p.text,
            ...(validated !== undefined ? { attachments: validated.blocks } : {}),
            ...(p.clientMessageId !== undefined ? { clientMessageId: p.clientMessageId } : {}),
          };
          // Same in-flight-switch handling sessions.send gives an ordinary
          // send: this branch already skips the interrupt path, so without
          // this check it would send straight to a runner that a quota or
          // manual switch may be mid-teardown on, or land ahead of the
          // switch's own still-unsent replay (see queueSendDuringSwitch).
          // This is reachable here specifically because turnActive can be
          // false (background tasks only) while the superseded runner is
          // still in `this.runners` during that window.
          if (this.quotaFailureInFlight.has(p.sessionId)) {
            this.queueSendDuringSwitch(p.sessionId, entry);
            return validated === undefined ? { ok: true } : { ok: true, attachedTokens: validated.estimate };
          }
          if (this.profileChains.has(p.sessionId)) this.bufferedTurns.set(p.sessionId, entry);
          traceRunnerSend('sessions.interruptAndSend', p.sessionId, p.clientMessageId);
          runner.send(p.text, validated?.blocks);
          return validated === undefined ? { ok: true } : { ok: true, attachedTokens: validated.estimate };
        }
        return await new Promise<RpcRequestMap['sessions.interruptAndSend']['result']>((resolve, reject) => {
          // Decision 6.3: Claude's own input queue accepts a send right
          // after interrupt() resolves and orders it against whatever a
          // background task notification starts next (6.3.A), so that path
          // never waits for an idle event. Codex, and any runner that
          // doesn't declare sendsAfterInterruptAck, stays on the
          // wait-for-idle path (6.3.B) because its turn stays live past the
          // acknowledgement until its own terminal event.
          const sendAfterAck = runner.sendsAfterInterruptAck === true;
          // Bounds the whole wait -- the interrupt acknowledgement alone on
          // the send-after-ack path, or that plus the runner's own idle
          // event on the wait-for-idle path -- not just one half of it:
          // either side can be what a runner fed back-to-back turns never
          // delivers. On firing, the pending entry is removed so a later,
          // unrelated idle event cannot still find it and deliver the stale
          // replacement as a surprise duplicate (see INTERRUPT_SEND_TIMEOUT_MS).
          const timeoutTimer = setTimeout(() => {
            const pending = this.interruptSends.get(p.sessionId);
            if (pending?.runner !== runner) return;
            this.interruptSends.delete(p.sessionId);
            reject(new Error(
              sendAfterAck
                ? `interrupt-and-send timed out after ${this.interruptSendTimeoutMs}ms: session ${p.sessionId}'s interrupt did not resolve`
                : `interrupt-and-send timed out after ${this.interruptSendTimeoutMs}ms: the turn on session ${p.sessionId} has not finished after interrupt`,
            ));
            this.jobCompletionDelivery?.request();
          }, this.interruptSendTimeoutMs);
          timeoutTimer.unref?.();
          this.interruptSends.set(p.sessionId, {
            runner,
            text: p.text,
            ...(validated !== undefined ? { attachments: validated.blocks, estimate: validated.estimate } : {}),
            ...(p.clientMessageId !== undefined ? { clientMessageId: p.clientMessageId } : {}),
            interruptConfirmed: false,
            yielded: false,
            resolve,
            reject,
            timeoutTimer,
          });
          void runner.interrupt().then(() => {
            const pending = this.interruptSends.get(p.sessionId);
            if (pending?.runner !== runner) return;
            if (sendAfterAck) {
              clearTimeout(pending.timeoutTimer);
              this.interruptSends.delete(p.sessionId);
              this.deliverPendingReplacement(p.sessionId, runner, pending);
              return;
            }
            pending.interruptConfirmed = true;
            void this.releaseInterruptSend(p.sessionId, runner);
          }).catch((error: unknown) => {
            const pending = this.interruptSends.get(p.sessionId);
            if (pending?.runner !== runner) return;
            clearTimeout(pending.timeoutTimer);
            this.interruptSends.delete(p.sessionId);
            reject(error instanceof Error ? error : new Error(String(error)));
            this.jobCompletionDelivery?.request();
          });
        });
      }
      case 'sessions.stopTask': {
        const p = params as RpcRequestMap['sessions.stopTask']['params'];
        // Task ids belong to a specific runner (RunnerState.tasks: "when the
        // runner goes, so does every id") and never carry across a switch
        // even when it succeeds, so mid-switch the accurate answer is "that
        // task is not running" rather than "nothing is attached" —
        // TaskNotFound over NotAttached, with no further effect on the
        // switch itself (unlike sessions.interrupt, this names one task, not
        // a request to cancel the run). Gated on quotaFailureInFlight alone
        // (see the same note on sessions.send above) so a manual switch to
        // no profile is covered too.
        if (this.quotaFailureInFlight.has(p.sessionId)) {
          throw new RpcError(
            RpcErrorCodes.TaskNotFound,
            `session ${p.sessionId} has no running task ${p.taskId}`,
          );
        }
        const runner = this.runners.get(p.sessionId);
        if (runner === undefined) {
          throw new RpcError(RpcErrorCodes.NotAttached, `session ${p.sessionId} has no runner`);
        }
        if (runner.stopTask === undefined) {
          throw new RpcError(
            RpcErrorCodes.NotAttached,
            `session ${p.sessionId}'s ${runner.kind} runner cannot stop a single task`,
          );
        }
        const stopped = await runner.stopTask(p.taskId);
        if (!stopped) {
          throw new RpcError(
            RpcErrorCodes.TaskNotFound,
            `session ${p.sessionId} has no running task ${p.taskId}`,
          );
        }
        return { stopped: true };
      }
      case 'tasks.list': {
        const p = params as RpcRequestMap['tasks.list']['params'];
        if (!p || typeof p.rootSessionId !== 'string' || p.rootSessionId.length === 0) {
          throw new RpcError(RpcErrorCodes.InvalidParams, 'rootSessionId must be a nonempty string');
        }
        if (p.cursor !== undefined && (typeof p.cursor !== 'string' || p.cursor.length === 0)) {
          throw new RpcError(RpcErrorCodes.InvalidParams, 'cursor must be a nonempty string when provided');
        }
        if (p.limit !== undefined && (!Number.isInteger(p.limit) || p.limit < 1 || p.limit > 1_000)) {
          throw new RpcError(RpcErrorCodes.InvalidParams, 'limit must be a positive integer no greater than 1000');
        }
        const service = this.requireTaskService();
        // A cursor is a retained historical snapshot and remains readable after
        // its root is deleted; a first page must prove the root still exists.
        if (p.cursor === undefined && await this.findSessionAnywhere(p.rootSessionId) === undefined) {
          throw new RpcError(RpcErrorCodes.SessionNotFound, `session ${p.rootSessionId} not found`);
        }
        try {
          const result = await service.list(p.rootSessionId, {
            ...(p.limit === undefined ? {} : { limit: p.limit }),
            ...(p.cursor === undefined ? {} : { cursor: p.cursor }),
          });
          connection.taskRoots.add(p.rootSessionId);
          return result;
        }
        catch (error) {
          if (error instanceof TaskRegistryError && error.code === 'TaskSnapshotExpired') {
            throw new RpcError(RpcErrorCodes.TaskSnapshotExpired, error.message);
          }
          throw error;
        }
      }
      case 'tasks.get': {
        const p = params as RpcRequestMap['tasks.get']['params'];
        if (!p || !validTaskRef(p.ref)) throw new RpcError(RpcErrorCodes.InvalidParams, 'ref must contain nonempty rootSessionId and taskKey');
        const service = this.requireTaskService();
        const node = await service.get(p.ref);
        if (node === undefined) throw new RpcError(RpcErrorCodes.TaskNotFound, 'task not found');
        connection.taskRoots.add(p.ref.rootSessionId);
        return { node };
      }
      case 'tasks.resolveTranscript': {
        const p = params as RpcRequestMap['tasks.resolveTranscript']['params'];
        if (!p || !validTaskRef(p.ref) || (p.lineageCursor !== undefined && (typeof p.lineageCursor !== 'string' || p.lineageCursor.length === 0)) || (p.lineageLimit !== undefined && (!Number.isSafeInteger(p.lineageLimit) || p.lineageLimit < 1))) {
          throw new RpcError(RpcErrorCodes.InvalidParams, 'ref, optional lineageCursor, and optional positive lineageLimit are invalid');
        }
        let result: RpcRequestMap['tasks.resolveTranscript']['result'] | undefined;
        try { result = await this.resolveTaskTranscript(p); }
        catch (error) {
          if (error instanceof TaskRegistryError && error.code === 'TaskSnapshotExpired') throw new RpcError(RpcErrorCodes.TaskSnapshotExpired, error.message);
          throw error;
        }
        if (result === undefined) throw new RpcError(RpcErrorCodes.TaskNotFound, 'task has no current provider-backed transcript target');
        connection.taskRoots.add(p.ref.rootSessionId);
        return result;
      }
      case 'tasks.stop': {
        const p = params as RpcRequestMap['tasks.stop']['params'];
        if (!p || !validTaskRef(p.ref) || (p.expectedExecutionId !== undefined && (typeof p.expectedExecutionId !== 'string' || p.expectedExecutionId.length === 0))) {
          throw new RpcError(RpcErrorCodes.InvalidParams, 'ref and optional expectedExecutionId must be nonempty strings');
        }
        const service = this.requireTaskService();
        const node = await service.get(p.ref);
        if (node === undefined) throw new RpcError(RpcErrorCodes.TaskNotFound, 'task not found');
        connection.taskRoots.add(p.ref.rootSessionId);
        if (p.expectedExecutionId !== undefined && node.executionId !== p.expectedExecutionId) {
          throw new RpcError(RpcErrorCodes.TaskIdentityMismatch, 'task execution identity no longer matches');
        }
        // This increment is deliberately observational.  Do not route to a
        // runner/provider even if a stale node happened to claim authority.
        throw new RpcError(RpcErrorCodes.TaskNotControllable, 'recursive task stop is not available in read-only mode');
      }
      case 'sessions.subagentTranscript': {
        const p = params as RpcRequestMap['sessions.subagentTranscript']['params'];
        return this.subagentTranscript(p);
      }
      case 'sessions.setPermissionMode': {
        const p = params as RpcRequestMap['sessions.setPermissionMode']['params'];
        assertSupportedPermissionMode(p.mode);
        const runner = this.runners.get(p.sessionId);
        if (runner === undefined) {
          throw new RpcError(
            RpcErrorCodes.NotAttached,
            `session ${p.sessionId} has no runner; resume first`,
          );
        }
        await runner.setPermissionMode(p.mode);
        return { ok: true };
      }
      case 'sessions.setModel': {
        const p = params as RpcRequestMap['sessions.setModel']['params'];
        const runner = this.runners.get(p.sessionId);
        if (runner === undefined) {
          throw new RpcError(
            RpcErrorCodes.NotAttached,
            `session ${p.sessionId} has no runner; resume first`,
          );
        }
        await this.setRunnerModel(p.sessionId, runner, p.model);
        return { ok: true };
      }
      case 'profiles.set': {
        const p = params as RpcRequestMap['profiles.set']['params'];
        return this.setProfile(p);
      }
      case 'sessions.settings': {
        const p = params as RpcRequestMap['sessions.settings']['params'];
        return this.sessionSettings(p.sessionId);
      }
      case 'models.list': {
        const parsed = modelsListSchema.safeParse(params);
        if (!parsed.success) throw new RpcError(RpcErrorCodes.InvalidParams, 'Invalid model list request');
        const p = parsed.data;
        // Settings use CLI-auth fetches/cache; an unprofiled session runner may
        // still have session-specific environment/configuration.
        if (p.provider !== undefined || p.refresh !== undefined) {
          const provider = p.provider ?? 'claude';
          if (p.refresh || !this.modelListCache.has(provider)) return this.refreshModelList(provider);
          return { models: this.modelListCache.get(provider) ?? [], source: 'cached' };
        }
        return { models: await this.listModels(p.sessionId) };
      }
      case 'copilotInference.setCredential': {
        const service = this.copilotInference;
        if (service === undefined) throw new RpcError(RpcErrorCodes.MethodNotFound, COPILOT_DISABLED_MESSAGE);
        const parsed = copilotSetCredentialSchema.safeParse(params);
        if (!parsed.success) throw new RpcError(RpcErrorCodes.InvalidParams, 'Invalid copilotInference.setCredential params');
        const { source, clear } = parsed.data;
        const token = parsed.data.token === undefined ? undefined : normalizeCredentialText(parsed.data.token);
        const login = parsed.data.login === undefined ? undefined : normalizeCredentialText(parsed.data.login);
        if ((parsed.data.token !== undefined && token === undefined) || (parsed.data.login !== undefined && login === undefined)) {
          throw new RpcError(RpcErrorCodes.InvalidParams, 'copilotInference.setCredential token or login is empty, too long, or has whitespace or control characters');
        }
        if (clear !== true && source === 'vscode' && token === undefined) {
          throw new RpcError(RpcErrorCodes.InvalidParams, 'copilotInference.setCredential with source vscode needs a token or clear');
        }
        if (source === 'gh' && token !== undefined) {
          throw new RpcError(RpcErrorCodes.InvalidParams, 'copilotInference.setCredential with source gh reads the token itself; omit token');
        }
        try {
          return { status: await service.setCredential({ source, ...(token === undefined ? {} : { token }), ...(login === undefined ? {} : { login }), ...(clear === true ? { clear } : {}) }) };
        } catch (err) {
          const ghFailure: CopilotCredentialErrorData | undefined = err instanceof GhTokenError ? { ghFailure: err.code } : undefined;
          throw new RpcError(RpcErrorCodes.AuthRequired, `could not read the gh token (${err instanceof Error ? err.message : 'failed'})`, ghFailure);
        }
      }
      case 'models.shortlist.get': {
        const parsed = modelShortlistGetSchema.safeParse(params);
        const key = parsed.success ? parseShortlistKey(parsed.data.key) : undefined;
        if (key === undefined) throw new RpcError(RpcErrorCodes.InvalidParams, 'Invalid model shortlist key');
        return shortlistFor(this.modelShortlists, key);
      }
      case 'models.shortlist.star': {
        const parsed = modelShortlistStarSchema.safeParse(params);
        const key = parsed.success ? parseShortlistKey(parsed.data.key) : undefined;
        if (!parsed.success || key === undefined) {
          throw new RpcError(RpcErrorCodes.InvalidParams, 'Invalid model shortlist star request');
        }
        const { starred } = parsed.data;
        const modelId = parsed.data.modelId.trim();
        if (modelId === '') throw new RpcError(RpcErrorCodes.InvalidParams, 'modelId must not be blank');
        const outcome = setStarred(this.modelShortlists, key, modelId, starred);
        if (outcome === 'limit') {
          throw new RpcError(RpcErrorCodes.InvalidParams, `at most ${MODEL_SHORTLIST_STAR_LIMIT} models can be starred`);
        }
        if (outcome === 'changed') this.shortlistChanged(key);
        return shortlistFor(this.modelShortlists, key);
      }
      case 'models.discover': {
        const parsed = modelsDiscoverSchema.safeParse(params);
        if (!parsed.success || validateProfile(parsed.data.profile as ProviderProfile).length > 0) {
          throw new RpcError(RpcErrorCodes.InvalidParams, 'Invalid model discovery request');
        }
        const { credential, refresh } = parsed.data;
        const profile = parsed.data.profile as ProviderProfile;
        const resolved = profile.noAuth || profile.transport === COPILOT_PROXY_TRANSPORT ? undefined : resolveCredential(profile, credential).value;
        const result = await this.modelDiscovery.resolveCatalogDetailed(profile, resolved, refresh);
        return { catalog: result.profile.catalog, source: result.source, ...(result.error ? { error: result.error } : {}) };
      }
      case 'permissions.respond': {
        const p = params as RpcRequestMap['permissions.respond']['params'];
        const runner = this.runners.get(p.sessionId);
        const decision: Parameters<Runner['respondPermission']>[1] = { behavior: p.behavior };
        if (p.updatedInput !== undefined) decision.updatedInput = p.updatedInput;
        if (p.message !== undefined) decision.message = p.message;
        if (runner === undefined || !runner.respondPermission(p.requestId, decision)) {
          throw new RpcError(
            RpcErrorCodes.NotAttached,
            `no pending permission ${p.requestId} on session ${p.sessionId}`,
          );
        }
        return { ok: true };
      }
      case 'fileHistory.versions': {
        const p = params as RpcRequestMap['fileHistory.versions']['params'];
        const versions = await listFileHistoryVersions(this.env.claudeDir, p.sessionId, p.filePath);
        return { versions };
      }
      case 'fileHistory.read': {
        const p = params as RpcRequestMap['fileHistory.read']['params'];
        const content = await readFileHistoryVersion(
          this.env.claudeDir,
          p.sessionId,
          p.filePath,
          p.version,
        );
        if (content === undefined) {
          throw new RpcError(
            RpcErrorCodes.SessionNotFound,
            `no file-history backup v${p.version} for ${p.filePath} in session ${p.sessionId}`,
          );
        }
        return { content };
      }
      case 'worktrees.list': {
        const p = params as RpcRequestMap['worktrees.list']['params'];
        return this.listWorktrees(p.repoPath);
      }
      case 'worktrees.remove': {
        const p = params as RpcRequestMap['worktrees.remove']['params'];
        const repoRoot = await this.requireRepoRoot(p.repoPath);
        const removeOptions: { force?: boolean; deleteBranch?: boolean } = {};
        if (p.force !== undefined) removeOptions.force = p.force;
        if (p.deleteBranch !== undefined) removeOptions.deleteBranch = p.deleteBranch;
        await this.stopRunnersUnder(p.worktreePath);
        try {
          await removeWorktree(repoRoot, p.worktreePath, removeOptions);
        } catch (error) {
          if (error instanceof WorktreeDirtyError) {
            throw new RpcError(RpcErrorCodes.WorktreeDirty, error.message);
          }
          if (error instanceof BranchNotMergedError) {
            throw new RpcError(RpcErrorCodes.BranchNotMerged, error.message);
          }
          throw error;
        }
        return { removed: true };
      }
      case 'worktrees.merge': {
        const p = params as RpcRequestMap['worktrees.merge']['params'];
        const repoRoot = await this.requireRepoRoot(p.repoPath);
        try {
          const commit = await mergeWorktree(repoRoot, p.branch);
          return { merged: true, commit };
        } catch (error) {
          if (error instanceof RepoDirtyError) {
            throw new RpcError(RpcErrorCodes.RepoDirty, error.message);
          }
          if (error instanceof MergeConflictError) {
            throw new RpcError(RpcErrorCodes.MergeConflict, error.message);
          }
          throw error;
        }
      }
      case 'history.list': {
        const p = params as RpcRequestMap['history.list']['params'];
        return this.listHistory(p);
      }
      case 'commands.list': {
        const p = params as RpcRequestMap['commands.list']['params'];
        if (p?.provider !== undefined && p.provider !== 'claude' && p.provider !== 'codex') {
          throw new RpcError(RpcErrorCodes.InvalidParams, 'unknown command provider');
        }
        return listCommands(this.env.claudeDir, p?.projectPath, p?.provider);
      }
      case 'files.search': {
        const p = params as RpcRequestMap['files.search']['params'];
        return this.searchFiles(p);
      }
      case 'sessions.search': {
        const p = params as RpcRequestMap['sessions.search']['params'];
        return this.searchTranscripts(connection, p);
      }
      default:
        throw new RpcError(RpcErrorCodes.MethodNotFound, `unknown method ${method}`);
    }
  }

  private async subscribe(
    connection: Connection,
    sessionId: string,
    tail?: number,
  ): Promise<RpcRequestMap['sessions.subscribe']['result']> {
    if (tail !== undefined && (!Number.isInteger(tail) || tail < 1 || tail > 10_000)) {
      throw new RpcError(RpcErrorCodes.InvalidParams, 'tail must be an integer between 1 and 10000');
    }
    const session = await this.decoratedSession(sessionId);
    if (session === undefined) {
      throw new RpcError(RpcErrorCodes.SessionNotFound, `session ${sessionId} not found`);
    }
    let feed = this.feeds.get(sessionId);
    if (feed === undefined) {
      feed = session.provider === 'codex'
        ? new CodexFeed(sessionId, {
          transportFactory: (onNotification) => this.codexPool.lease({ onNotification }),
          ...(tail === undefined ? {} : { initialPageSize: tail }),
          allowUnpersistedThread: this.freshCodexThreads.has(sessionId),
        })
        : this.createSessionFeed(session);
      this.feeds.set(sessionId, feed);
    }
    const items = await feed.start();

    connection.subscriptions.get(sessionId)?.();
    const unsubscribe = feed.subscribe({
      onAppend: (item) =>
        this.notify(connection, 'chat.append', { sessionId, item, cursor: String(Date.now()) }),
      onReplace: (item) =>
        this.notify(connection, 'chat.replace', { sessionId, item, cursor: String(Date.now()) }),
    });
    connection.subscriptions.set(sessionId, unsubscribe);
    this.idleRelease.cancel(sessionId);

    // Approval requests outlive their windows. Replay the current pending set
    // on every subscription, including reopening a panel on the same socket.
    for (const request of this.pendingPermissions.get(sessionId)?.values() ?? []) {
      this.notify(connection, 'permission.request', { request });
    }

    // Attached sessions with no runner-reported context yet: refresh lazily so
    // the meter fills in shortly after the panel opens.
    const runner = this.runners.get(sessionId);
    if (runner?.getContextUsage !== undefined && this.runnerState.get(sessionId)?.contextUsage === undefined) {
      void runner
        .getContextUsage()
        .then((usage) => this.updateRunnerState(sessionId, { contextUsage: usage }))
        .catch(() => undefined);
    }

    const result: RpcRequestMap['sessions.subscribe']['result'] = {
      items: [...items, ...(this.runnerNotices.get(sessionId) ?? [])],
      cursor: String(Date.now()),
      session,
      pendingPermissions: [...(this.pendingPermissions.get(sessionId)?.values() ?? [])],
    };
    // Tail-window snapshots leave everything before the window unloaded;
    // hand the client a paging cursor unless the window starts at byte 0.
    if (feed instanceof CodexFeed && feed.snapshotEarlierCursor !== undefined) result.earlier = {cursor: feed.snapshotEarlierCursor};
    const startOffset = feed.snapshotStartOffset;
    if (startOffset !== undefined && startOffset > 0) {
      result.earlier = { cursor: String(startOffset) };
    }
    return result;
  }

  /** Internal-only bridge for the later jobs.sample/feed RPC handlers. */
  async prepareJobSessionMessage(sessionId: string, text: string): Promise<PreparedJobMessage> {
    const target = await this.knownSession(sessionId);
    if (target === undefined) throw new JobSessionDeliveryError('Target session is unavailable.', 'Refused', false);
    const delivery = new JobSessionDelivery({
      sessionId,
      provider: target.provider === 'codex' ? 'codex' : 'claude',
      runner: () => this.runners.get(sessionId),
      switching: () => this.quotaFailureInFlight.has(sessionId) || this.interruptSends.has(sessionId),
      acquireFeed: async () => {
        const session = await this.knownSession(sessionId);
        if (session === undefined) throw new JobSessionDeliveryError('Target session is unavailable.', 'Refused', false);
        let feed = this.feeds.get(sessionId);
        if (feed === undefined) {
          feed = session.provider === 'codex'
            ? new CodexFeed(sessionId, { transportFactory: (onNotification) => this.codexPool.lease({ onNotification }), allowUnpersistedThread: this.freshCodexThreads.has(sessionId) })
            : this.createSessionFeed(session);
          this.feeds.set(sessionId, feed);
        }
        const initial = await feed.start();
        return { knownItemIds: new Set(initial.map((item) => item.id)), subscribe: (events) => feed!.subscribe(events), release: () => this.reapFeeds() };
      },
    });
    return delivery.prepare(text);
  }

  /**
   * Page backward from a byte-offset cursor: reduce the window of lines
   * ending just before the cursor, snapped forward to a turn start so tool
   * pairs stay within one page.
   */
  private async loadEarlier(
    params: RpcRequestMap['sessions.loadEarlier']['params'],
  ): Promise<RpcRequestMap['sessions.loadEarlier']['result']> {
    const session = await this.findSessionAnywhere(params.sessionId);
    if (session === undefined) {
      throw new RpcError(RpcErrorCodes.SessionNotFound, `session ${params.sessionId} not found`);
    }
    // Codex history is returned as one app-server snapshot in the MVP and
    // never advertises an earlier cursor, so clients should not reach this.
    if (session.provider === 'codex') {
      try {
        const feed = this.feeds.get(params.sessionId);
        const page = feed instanceof CodexFeed
          ? await feed.loadEarlier(params.cursor, params.lines)
          : await loadCodexPage((method, p) => this.requestCodex(method, p), params.sessionId, params.cursor, params.lines);
        const items = page.items;
        return {items, ...(page.earlierCursor === undefined ? {} : {earlier: {cursor: page.earlierCursor}})};
      }
      catch (error) { if (error instanceof Error && error.message.startsWith('lines must')) throw new RpcError(RpcErrorCodes.InvalidParams, error.message); throw error; }
    }
    const offset = Number(params.cursor);
    if (!Number.isInteger(offset) || offset < 0) {
      throw new RpcError(
        RpcErrorCodes.InvalidParams,
        `cursor must be a non-negative integer byte offset, got ${JSON.stringify(params.cursor)}`,
      );
    }
    const requestedLines = params.lines ?? TAIL_SNAPSHOT_LINES;
    if (
      !Number.isInteger(requestedLines) ||
      requestedLines < 1 ||
      requestedLines > LOAD_EARLIER_MAX_LINES
    ) {
      throw new RpcError(
        RpcErrorCodes.InvalidParams,
        `lines must be a positive integer at most ${LOAD_EARLIER_MAX_LINES}, got ${JSON.stringify(params.lines)}`,
      );
    }
    const windowMaxBytes = envInt('SESSIONPLANE_WINDOW_MAX_BYTES') ?? DEFAULT_WINDOW_MAX_BYTES;
    const readPage = (lineCount: number): Promise<TailWindow> =>
      // readWindowBefore clamps the cursor to the file size.
      readWindowBefore(session.transcriptPath, offset, lineCount, windowMaxBytes);

    let window;
    try {
      window = await readPage(requestedLines);
    } catch (error) {
      // Only a missing transcript (fresh session) means "nothing earlier";
      // any other failure must surface so the client keeps its cursor and
      // can retry instead of silently losing the rest of the history.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return { items: [] };
    }
    if (window.lines.length === 0 && window.endOffset > 0) {
      // A window that makes no progress would strand everything before the
      // cursor; fail loudly so the client's retry path keeps the cursor.
      throw new RpcError(
        RpcErrorCodes.InternalError,
        `empty page window at cursor ${params.cursor} (endOffset ${window.endOffset})`,
      );
    }
    let snapped = snapWindowToTurnStart(window);
    // Turns longer than the requested page leave no turn start to snap to and
    // the page would open mid-turn (orphan tool_results, forever-pending
    // tools). Grow the window until a turn start appears, the file start or
    // the byte cap is reached, or growth stalls (oversized-line windows).
    let lineCount = requestedLines;
    while (
      !windowStartsAtTurnStart(snapped) &&
      window.startOffset > 0 &&
      window.endOffset - window.startOffset < SNAP_GROWTH_MAX_BYTES
    ) {
      lineCount *= 2;
      const wider = await readPage(lineCount);
      if (wider.startOffset >= window.startOffset) break;
      window = wider;
      snapped = snapWindowToTurnStart(wider);
    }

    const liveFeed = this.feeds.get(params.sessionId);
    const subagents =
      (liveFeed instanceof SessionFeed ? liveFeed.subagentsCache : undefined) ??
      (await loadSubagents(session.transcriptPath, { maxBytes: resolveSidecarMaxBytes() }));
    // Namespaced fallback ids: each page has its own reducer, and without a
    // namespace uuid-less records on different pages would mint colliding ids.
    const reducer = new ChainReducer({ subagents, idNamespace: String(snapped.startOffset) });
    for (const text of snapped.lines) {
      const parsed = parseLine(text);
      if (parsed !== null && isRecordLine(parsed)) reducer.feed(parsed);
    }
    const result: RpcRequestMap['sessions.loadEarlier']['result'] = { items: reducer.items };
    if (snapped.lines.length > 0 && snapped.startOffset > 0) {
      result.earlier = { cursor: String(snapped.startOffset) };
    }
    return result;
  }

  /**
   * Recent prompts from ~/.claude/history.jsonl: tail-read within a byte
   * budget, newest first, deduplicated by sessionId (newest kept), entries
   * without a sessionId skipped. A missing file yields an empty list.
   */
  private async listHistory(
    params: RpcRequestMap['history.list']['params'],
  ): Promise<RpcRequestMap['history.list']['result']> {
    const historyPath = join(this.env.claudeDir, 'history.jsonl');
    let window;
    try {
      window = await readTailWindow(historyPath, Number.MAX_SAFE_INTEGER, HISTORY_READ_BUDGET_BYTES);
    } catch {
      return { entries: [] };
    }
    const limit = params.limit ?? HISTORY_DEFAULT_LIMIT;
    const seen = new Set<string>();
    const entries: RpcRequestMap['history.list']['result']['entries'] = [];
    for (let i = window.lines.length - 1; i >= 0 && entries.length < limit; i--) {
      const text = window.lines[i];
      if (text === undefined) continue;
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        continue;
      }
      if (typeof raw !== 'object' || raw === null) continue;
      const entry = raw as {
        display?: unknown;
        timestamp?: unknown;
        project?: unknown;
        sessionId?: unknown;
      };
      // Older history lines predate sessionId; without one there is nothing to open.
      if (typeof entry.sessionId !== 'string') continue;
      if (typeof entry.display !== 'string') continue;
      const project = typeof entry.project === 'string' ? entry.project : '';
      if (params.project !== undefined && project !== params.project) continue;
      if (seen.has(entry.sessionId)) continue;
      seen.add(entry.sessionId);
      const timestamp =
        typeof entry.timestamp === 'number' ? new Date(entry.timestamp).toISOString() : '';
      entries.push({ display: entry.display, timestamp, project, sessionId: entry.sessionId });
    }
    return { entries };
  }

  /**
   * Available models for the target session's provider and profile,
   * preferring that session's own runner, then any other attached runner on
   * the same provider AND the same profile (undefined profile id counts as
   * its own group: "unprofiled"), then — for the unprofiled group only —
   * the per-provider persisted cache. Runners of a different provider are
   * never consulted, so a Codex session is never shown Claude's models or
   * vice versa; runners on a different profile (or no profile) are never
   * consulted either, so a profiled runner's custom catalog is never served
   * to, or persisted as, the shared unprofiled list. Missing runners are not
   * an error: callers get whatever list is known, possibly empty.
   * `sessionId` absent (no session context) is treated as the unprofiled
   * 'claude' group, matching the rest of the daemon's
   * `session.provider ?? 'claude'` convention.
   *
   * Provider/profile for the target come from the attached runner's own
   * recorded context (runnerContext) when it has one, so a live runner never
   * needs a findSessionAnywhere call here (a live thread/read for Codex).
   * findSessionAnywhere runs at most once, only for a target with no runner,
   * to read its provider and last-known activeProfileId; when even that
   * lookup misses, the session and its provider are both unknown, so this
   * returns [] rather than guessing a provider, and never touches the cache.
   */
  private async listModels(sessionId?: string): Promise<ModelChoice[]> {
    let provider: AgentProvider;
    let profileId: string | undefined;
    const ownRunner = sessionId === undefined ? undefined : this.runners.get(sessionId);
    if (sessionId === undefined) {
      provider = 'claude';
      profileId = undefined;
    } else if (ownRunner !== undefined && this.runnerContext.has(sessionId)) {
      const context = this.runnerContext.get(sessionId);
      provider = context?.provider ?? 'claude';
      profileId = context?.profileId;
    } else if (ownRunner !== undefined) {
      // A runner attached but somehow missing its recorded context (should
      // not happen: attach() always sets both together) — default rather
      // than guess a profile scope that could leak a profiled catalog.
      provider = 'claude';
      profileId = undefined;
    } else {
      const session = await this.findSessionAnywhere(sessionId);
      if (session === undefined) return [];
      provider = session.provider ?? 'claude';
      profileId = session.activeProfileId;
    }
    const candidates: Runner[] = [];
    if (ownRunner !== undefined) candidates.push(ownRunner);
    for (const [runnerSessionId, runner] of this.runners) {
      if (runnerSessionId === sessionId) continue;
      const context = this.runnerContext.get(runnerSessionId);
      if (context === undefined) continue;
      if (context.provider !== provider || context.profileId !== profileId) continue;
      candidates.push(runner);
    }
    for (const runner of candidates) {
      if (runner.listModels === undefined) continue;
      try {
        const models = await runner.listModels();
        if (models.length > 0) {
          // Persist only the unprofiled group: a profiled catalog is
          // specific to that profile's credentials/base URL and must never
          // become the shared per-provider fallback.
          if (profileId === undefined) {
            this.modelListCache.set(provider, models);
            void this.writeModelListStore();
          }
          return models;
        }
      } catch {
        // A dead or busy runner cannot enumerate models; try the next one.
      }
    }
    return profileId === undefined ? this.modelListCache.get(provider) ?? [] : [];
  }

  /** Record runner-reported facts and push the refreshed session to clients. */
  private updateRunnerState(sessionId: string, patch: Partial<RunnerState>): void {
    let state = this.runnerState.get(sessionId);
    if (state === undefined) {
      // No runner and no overlay means nothing to record: a runner that
      // reports its final facts on the way out (stop() clears its task list)
      // can land here after 'exited' already dropped the entry, and creating
      // one for it would leave a runner-less session carrying runner facts
      // forever.
      if (!this.runners.has(sessionId)) {
        this.publishRunnerFacts(sessionId);
        return;
      }
      state = {};
      this.runnerState.set(sessionId, state);
    }
    if (patch.model !== undefined) state.model = patch.model;
    if (patch.permissionMode !== undefined) state.permissionMode = patch.permissionMode;
    if (patch.contextUsage !== undefined) state.contextUsage = patch.contextUsage;
    if (patch.tasks !== undefined) state.tasks = patch.tasks;
    this.publishRunnerFacts(sessionId);
  }

  /** Push the refreshed session after a runner-reported fact changed. */
  private publishRunnerFacts(sessionId: string): void {
    const runner = this.runners.get(sessionId);
    const status = runner === undefined ? 'idle' : mapRunnerStatus(runner.status);
    void this.broadcastSessionStatus(sessionId, status);
  }

  /**
   * Fold a runner's latest running total into what the session has spent.
   * Each run reports cumulatively, so the total replaces this run's previous
   * figure rather than adding to it; a figure smaller than the last one means
   * the run started over (a resume, or a mid-session reset), which banks what
   * the previous run reached instead of losing it.
   */
  private noteSessionCost(sessionId: string, runUsd: number): void {
    if (!Number.isFinite(runUsd) || runUsd <= 0) return;
    const cost = this.sessionCost.get(sessionId) ?? { baseUsd: 0, runUsd: 0 };
    if (runUsd < cost.runUsd) {
      cost.baseUsd += cost.runUsd;
      cost.runUsd = runUsd;
    } else {
      cost.runUsd = runUsd;
    }
    this.sessionCost.set(sessionId, cost);
    this.publishRunnerFacts(sessionId);
  }

  /**
   * Bank the run in progress, so the next run's cumulative figures add to it
   * rather than replacing it. Called when a runner attaches: the run that
   * reported before it has ended, whatever it last said stands.
   */
  private bankSessionCost(sessionId: string): void {
    const cost = this.sessionCost.get(sessionId);
    if (cost === undefined || cost.runUsd === 0) return;
    cost.baseUsd += cost.runUsd;
    cost.runUsd = 0;
  }

  /**
   * What this daemon has seen a session spend, or undefined if it has seen
   * nothing. A floor, not a lifetime total, and deliberately so: transcripts
   * on disk carry no cost at all — no result records, no cost fields on any
   * record, and CC's own stats cache is global, stale and zero-valued — so
   * spend from before this daemon attached, or from turns driven by the CLI,
   * is not recoverable from anywhere. A session this daemon has never driven
   * therefore reports nothing rather than zero, which is why no cost threads
   * through SessionMeta or toSession.
   */
  private costFor(sessionId: string): number | undefined {
    const cost = this.sessionCost.get(sessionId);
    // Runs on the Copilot proxy are billed in credits, so the SDK's estimate
    // (computed from Anthropic prices) is not recorded for them and the
    // session's Copilot credits are added here at USD_PER_CREDIT. A session
    // that moved between profiles then shows one USD floor: SDK cost for the
    // Anthropic-priced runs plus credit cost for the Copilot runs.
    const credits = this.copilotUsage.get(sessionId)?.credits ?? 0;
    if (cost === undefined && credits <= 0) return undefined;
    const total = (cost === undefined ? 0 : cost.baseUsd + cost.runUsd) + credits * USD_PER_CREDIT;
    if (total <= 0) return undefined;
    const scale = 10 ** COST_DECIMALS;
    return Math.round(total * scale) / scale;
  }

  /**
   * Serve one subagent's sidecar transcript.
   *
   * Read-only by construction rather than by policy: a sidecar's records
   * carry the PARENT session's sessionId, so there is no id to resume and no
   * session to open — the sidecar is a conversation, not a session.
   *
   * Two ways in, because neither reaches every subagent on disk. The sidecar
   * metadata names the spawning tool call, but a quarter of sidecars have no
   * metadata file at all; the Agent tool's own result text names the agentId,
   * which covers most of the rest. Measured over ~/.claude/projects on
   * 2026-08-13: metadata alone reached 69.7% of Agent calls that had a
   * result, the result text alone 92.4%, the two together 94.5%.
   */
  private async subagentTranscript(
    params: RpcRequestMap['sessions.subagentTranscript']['params'],
  ): Promise<RpcRequestMap['sessions.subagentTranscript']['result']> {
    const session = await this.findSessionAnywhere(params.sessionId);
    if (session === undefined) {
      throw new RpcError(RpcErrorCodes.SessionNotFound, `session ${params.sessionId} not found`);
    }
    if (params.agentId === undefined && params.toolUseId === undefined) {
      throw new RpcError(
        RpcErrorCodes.InvalidParams,
        'sessions.subagentTranscript needs an agentId or a toolUseId',
      );
    }
    const sidecars = await listSidecars(session.transcriptPath);

    let ref = params.agentId === undefined
      ? undefined
      : sidecars.find((candidate) => candidate.agentId === params.agentId);
    let toolUseId = params.toolUseId;
    if (ref === undefined && toolUseId !== undefined) {
      ref = sidecars.find((candidate) => candidate.toolUseId === toolUseId);
      if (ref === undefined) {
        const agentId = await this.agentIdForToolUse(session.transcriptPath, toolUseId);
        if (agentId !== undefined) {
          ref = sidecars.find((candidate) => candidate.agentId === agentId);
        }
      }
    }
    if (ref === undefined) {
      throw new RpcError(
        RpcErrorCodes.TaskNotFound,
        `session ${params.sessionId} has no subagent transcript for ${params.agentId ?? params.toolUseId ?? '(nothing)'}`,
      );
    }
    if (toolUseId === undefined) toolUseId = ref.toolUseId;

    // Bounded: a sidecar is as big as the work it recorded, and the whole
    // reduction crosses this socket in one response. A truncated read leads
    // with a system item saying so, which is what tells a client it is looking
    // at the end of a conversation rather than all of it.
    const maxBytes = resolveSidecarMaxBytes();
    const { items, startedAt } = await loadSidecarChain(ref, { maxBytes });
    const result: RpcRequestMap['sessions.subagentTranscript']['result'] = {
      agentId: ref.agentId,
      items,
      summary: summarizeChain(items, { startedAt }),
    };
    if (toolUseId !== undefined) result.toolUseId = toolUseId;
    if (ref.agentType !== undefined) result.agentType = ref.agentType;
    if (ref.description !== undefined) result.description = ref.description;
    if (ref.model !== undefined) result.model = ref.model;
    return result;
  }

  /** Validate a durable target against the provider without reading its transcript. */
  private async resolveTaskTranscript(
    params: RpcRequestMap['tasks.resolveTranscript']['params'],
  ): Promise<RpcRequestMap['tasks.resolveTranscript']['result'] | undefined> {
    const result = await this.requireTaskService().resolveTranscript(params.ref, {
      ...(params.lineageLimit === undefined ? {} : { limit: params.lineageLimit }),
      ...(params.lineageCursor === undefined ? {} : { cursor: params.lineageCursor }),
    });
    if (!result) return undefined;
    const target = result.target;
    if (target.provider === 'claude') {
      const session = await this.findSessionAnywhere(target.sessionId);
      if (!session || (session.provider !== undefined && session.provider !== 'claude')) return undefined;
      const sidecars = await listSidecars(session.transcriptPath);
      return sidecars.some((sidecar) => sidecar.agentId === target.agentId) ? result : undefined;
    }
    try {
      const request = this.taskCodexRequest ?? ((method: string, value: unknown) => this.requestCodex(method, value));
      const raw = await request('thread/read', { threadId: target.threadId, includeTurns: false });
      const thread = raw && typeof raw === 'object' ? (raw as { thread?: unknown }).thread : undefined;
      return thread && typeof thread === 'object' && (thread as { id?: unknown }).id === target.threadId ? result : undefined;
    } catch { return undefined; }
  }

  /**
   * Recover a subagent's agentId from the main transcript, for the sidecars
   * whose metadata file is missing or does not name the spawning tool call.
   * The Agent tool's result text carries it verbatim.
   */
  private async agentIdForToolUse(
    transcriptPath: string,
    toolUseId: string,
  ): Promise<string | undefined> {
    try {
      for await (const parsed of streamParsedLines(transcriptPath)) {
        if (parsed.kind !== 'user') continue;
        const content = parsed.line.message?.content;
        if (!Array.isArray(content)) continue;
        for (const block of content) {
          if (block.type !== 'tool_result' || block.tool_use_id !== toolUseId) continue;
          const text =
            typeof block.content === 'string'
              ? block.content
              : Array.isArray(block.content)
                ? block.content
                    .map((part) =>
                      typeof (part as { text?: unknown }).text === 'string'
                        ? ((part as { text: string }).text)
                        : '',
                    )
                    .join('\n')
                : '';
          const agentId = agentIdFromToolResult(text);
          if (agentId !== undefined) return agentId;
        }
      }
    } catch {
      // Transcript unreadable: the caller reports the subagent as not found.
    }
    return undefined;
  }

  private validateRequestedProfile(provider: AgentProvider, profile: ProviderProfile): void {
    const problems = validateProfile(profile);
    if (!profile.harnesses.includes(provider)) {
      problems.push(`Profile '${profile.id}' does not serve the '${provider}' harness.`);
    }
    if (problems.length > 0) {
      throw new RpcError(RpcErrorCodes.InvalidParams, problems.join(' '));
    }
  }

  /**
   * For a copilot-proxy profile: validates it, then refuses the launch with an
   * RPC error naming the repair step (flag off, no token, signed out, no
   * Copilot plan) or starts the proxy and returns what the launch needs. Any
   * other profile returns undefined. Issues no credential.
   */
  private async prepareCopilotLaunch(
    provider: AgentProvider,
    profile: ProviderProfile | undefined,
  ): Promise<CopilotLaunchContext | undefined> {
    if (profile?.transport !== COPILOT_PROXY_TRANSPORT) return undefined;
    this.validateRequestedProfile(provider, profile);
    try {
      return await this.copilotTransport.prepare();
    } catch (error) {
      if (error instanceof CopilotLaunchRefusal) {
        throw new RpcError(
          error.kind === 'disabled'
            ? RpcErrorCodes.InvalidParams
            : error.kind === 'unavailable'
              ? RpcErrorCodes.InternalError
              : RpcErrorCodes.AuthRequired,
          error.message,
        );
      }
      throw error;
    }
  }

  /**
   * Validate a requested profile against the harness it must serve and reduce
   * it, with its secret, to launch settings. The secret exists only inside
   * this call and the resolution it returns; the log line carries variable
   * names, never values. Undefined in, undefined out — an unprofiled request
   * resolves to nothing at all.
   */
  private resolveRequestedProfile(
    provider: AgentProvider,
    profile: RpcRequestMap['sessions.create']['params']['profile'],
    profileSecret: string | undefined,
    model?: string,
    env?: Record<string, string>,
    copilot?: { context: CopilotLaunchContext; credential: string },
  ): ResolvedProfile | undefined {
    if (profile === undefined && env === undefined) return undefined;
    if (profile === undefined) {
      return env === undefined ? undefined : resolveProfile({ harness: provider, env });
    }
    this.validateRequestedProfile(provider, profile);
    if (profile.transport === COPILOT_PROXY_TRANSPORT && copilot === undefined) {
      throw new RpcError(RpcErrorCodes.InternalError, `profile '${profile.id}' needs a prepared Copilot launch`);
    }
    const resolved = resolveProfile({
      harness: provider,
      profile,
      ...(profile.transport === COPILOT_PROXY_TRANSPORT && copilot !== undefined
        ? {
            copilot: {
              proxyUrl: copilot.context.proxyUrl,
              catalog: copilot.context.catalog,
              refused: this.copilotInference?.client.refusedModels() ?? [],
              credential: copilot.credential,
            },
          }
        : {}),
      ...(profileSecret !== undefined ? { secret: profileSecret } : {}),
      ...(model !== undefined ? { primaryModel: model } : {}),
      ...(env !== undefined ? { env } : {}),
    });
    log(
      'info',
      `session profile '${profile.id}' for ${provider}: ${credentialSafeSummary(resolved)}`,
    );
    return resolved;
  }

  /**
   * Reduce `profile` plus `profileFallbacks` to the ordered chain the daemon
   * keeps in memory for this session, or undefined when there is nothing to
   * fall back to. Every entry (primary included) is validated the same way
   * resolveRequestedProfile validates the primary alone, and for the same
   * reason: a malformed profile is refused before any side effect (worktree
   * creation, runner start) rather than discovered mid-run. Secrets are
   * carried through unresolved — resolveProfile runs again per entry, at the
   * moment that entry actually launches, in resume()/create()/on a fallback
   * switch — so nothing here ever touches a credential beyond passing it
   * along.
   */
  private validateFallbackChain(
    provider: AgentProvider,
    profile: ProviderProfile | undefined,
    profileSecret: string | undefined,
    profileFallbacks: ProfileFallbackParam[] | undefined,
    env?: Record<string, string>,
  ): ProfileFallbackEntry[] | undefined {
    if (profile === undefined || profileFallbacks === undefined || profileFallbacks.length === 0) {
      return undefined;
    }
    // Copilot quota errors are unclassified, so the Copilot transport never takes
    // part in a fallback chain: a Copilot primary runs alone and a Copilot
    // fallback is dropped.
    if (profile.transport === COPILOT_PROXY_TRANSPORT) {
      log('info', `profile '${profile.id}' uses the ${COPILOT_PROXY_TRANSPORT} transport; fallback chain ignored`);
      return undefined;
    }
    const entries: ProfileFallbackEntry[] = [
      { profile, ...(profileSecret !== undefined ? { secret: profileSecret } : {}), ...(env !== undefined ? { env } : {}) },
    ];
    for (const fallback of profileFallbacks) {
      const problems = validateProfile(fallback.profile);
      if (!fallback.profile.harnesses.includes(provider)) {
        problems.push(`Profile '${fallback.profile.id}' does not serve the '${provider}' harness.`);
      }
      if (problems.length > 0) {
        throw new RpcError(RpcErrorCodes.InvalidParams, problems.join(' '));
      }
      if (fallback.profile.transport === COPILOT_PROXY_TRANSPORT) {
        log('info', `profile '${fallback.profile.id}' uses the ${COPILOT_PROXY_TRANSPORT} transport; left out of the fallback chain`);
        continue;
      }
      entries.push({
        profile: fallback.profile,
        ...(fallback.profileSecret !== undefined ? { secret: fallback.profileSecret } : {}),
        ...(env !== undefined ? { env } : {}),
      });
    }
    return entries;
  }

  /**
   * Read profileFallbackStorePath and populate profileFallbackStore plus
   * profileHistoryEntries from it. Called once, from listen(), before this
   * daemon accepts any connection: a session decorated before this runs
   * would answer with no activeProfileId/profileHistory even though the file
   * has them, which is exactly the restart gap this store exists to close.
   */
  private async restoreProfileFallbackStore(): Promise<void> {
    const loaded = await loadProfileFallbackStore(this.profileFallbackStorePath);
    for (const [sessionId, state] of loaded) {
      this.profileFallbackStore.set(sessionId, state);
      this.profileHistoryEntries.set(sessionId, state.profileHistory);
    }
  }

  /** Persist the current profileFallbackStore in full. Errors are logged, not thrown: a
   *  session's in-memory fallback state stays correct either way, and a failed write here
   *  should not fail the RPC or turn that triggered it. */
  private writeProfileFallbackStore(): Promise<void> {
    const snapshot = new Map(this.profileFallbackStore);
    this.profileFallbackWrites = this.profileFallbackWrites
      .then(() => saveProfileFallbackStore(this.profileFallbackStorePath, snapshot))
      .catch((error) => {
        log('error', `failed to write ${this.profileFallbackStorePath}: ${String(error)}`);
      });
    return this.profileFallbackWrites;
  }

  /** Drop a session's persisted fallback record, in memory and on disk, if it has one. */
  private forgetPersistedProfileFallback(sessionId: string): void {
    if (!this.profileFallbackStore.delete(sessionId)) return;
    void this.writeProfileFallbackStore();
  }

  /**
   * Read modelListStorePath and populate modelListCache from it. Called once,
   * from listen(), before this daemon accepts any connection, mirroring
   * restoreProfileFallbackStore(): a models.list answered before this runs
   * would report empty even though the file has a cached list.
   */
  private async restoreModelListStore(): Promise<void> {
    const loaded = await loadModelListStore(this.modelListStorePath);
    for (const [provider, models] of loaded) this.modelListCache.set(provider, models);
  }

  /**
   * The real per-provider fetchers, gated on each provider actually being
   * usable on this machine/daemon so a fetch is never attempted (and never
   * logged as a failure) for a provider nobody configured:
   * - claude: skipped when the CLI is not on PATH, or when readAuthRequired
   *   reports this Claude installation needs re-authentication (the same
   *   signal sessions.ts and observer.ts use elsewhere) -- a fetch would
   *   only fail anyway, noisily, on every restart until the user re-authed.
   * - codex: skipped when this daemon has no codexHome (the same switch
   *   SessionService uses to decide whether Codex discovery runs at all) or
   *   the codex CLI is not on PATH.
   */
  private async computeDefaultModelListFetchers(): Promise<Partial<Record<AgentProvider, () => Promise<ModelChoice[]>>>> {
    const fetchers: Partial<Record<AgentProvider, () => Promise<ModelChoice[]>>> = {};
    if (findClaudeExecutable() !== undefined && !(await readAuthRequired(this.env.claudeDir))) {
      fetchers.claude = fetchClaudeModelListAtStartup;
    }
    if (this.env.codexHome !== undefined && isCodexInstalled()) {
      fetchers.codex = fetchCodexModelListAtStartup;
    }
    return fetchers;
  }

  /**
   * Fetch and save a model list for any provider restoreModelListStore()
   * left with nothing cached (TASK-97 AC #3), so a 'done' session's model
   * picker is populated on a fresh install without starting that session.
   * Never throws and is never awaited by its caller: each provider's fetch
   * is independently caught, so one provider's failure or timeout cannot
   * affect the other, and a failure here leaves that provider's cache empty
   * (exactly as if this fetch had never run) rather than touching the store.
   */
  private async fetchMissingModelListsAtStartup(): Promise<void> {
    const fetchers = this.modelListFetcherOverrides ?? await this.computeDefaultModelListFetchers();
    await Promise.allSettled(
      (Object.entries(fetchers) as [AgentProvider, () => Promise<ModelChoice[]>][])
        .filter(([provider]) => !this.modelListCache.has(provider))
        .map(async ([provider, fetch]) => {
          try {
            const models = await fetch();
            if (models.length === 0) return;
            this.modelListCache.set(provider, models);
            await this.writeModelListStore();
          } catch (error) {
            log('error', `startup model list fetch failed for ${provider}: ${describeError(error)}`);
          }
        }),
    );
  }

  private refreshModelList(provider: AgentProvider): Promise<RpcRequestMap['models.list']['result']> {
    const existing = this.modelListRefreshes.get(provider);
    if (existing) return existing;
    const pending = (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let error: 'timeout' | 'unavailable' | undefined;
      try {
        const fetchers = this.modelListFetcherOverrides ?? await this.computeDefaultModelListFetchers();
        const fetcher = fetchers[provider];
        if (fetcher) {
          const models = await Promise.race([
            fetcher(),
            new Promise<never>((_, reject) => { timer = setTimeout(() => { error = 'timeout'; reject(new Error('timeout')); }, STARTUP_MODEL_LIST_FETCH_TIMEOUT_MS); }),
          ]);
          if (models.length > 0) {
            this.modelListCache.set(provider, models);
            void this.writeModelListStore();
            return { models, source: 'live' as const };
          }
        }
        error = 'unavailable';
      } catch { error ??= 'unavailable'; log('warn', `model list refresh unavailable for ${provider}`); }
      finally { clearTimeout(timer); }
      const models = this.modelListCache.get(provider) ?? [];
      return { models, source: models.length ? 'stale' as const : 'fallback' as const, error };
    })().finally(() => { this.modelListRefreshes.delete(provider); });
    this.modelListRefreshes.set(provider, pending);
    return pending;
  }

  /** Persist the current modelListCache in full. Errors are logged, not thrown: the
   *  in-memory cache stays correct either way, and a failed write here should not
   *  fail the RPC that triggered it. */
  private writeModelShortlistStore(): void {
    const snapshot = new Map(this.modelShortlists);
    this.modelShortlistWrites = this.modelShortlistWrites
      .then(() => saveModelShortlistStore(this.modelShortlistStorePath, snapshot))
      .catch((error) => {
        log('error', `failed to write ${this.modelShortlistStorePath}: ${String(error)}`);
      });
  }

  /** Persist and tell every client; callers invoke this only after a real change. */
  private shortlistChanged(key: ModelShortlistKey): void {
    this.writeModelShortlistStore();
    const shortlist = shortlistFor(this.modelShortlists, key);
    for (const connection of this.connections) {
      this.notify(connection, 'models.shortlistChanged', { key, shortlist });
    }
  }

  /** Record `model` as a recent for the profile (or provider, when unprofiled). */
  private recordRecentModel(provider: AgentProvider, profileId: string | undefined, model: string): void {
    const modelId = model.trim();
    if (modelId === '') return;
    const key: ModelShortlistKey = profileId !== undefined ? { profileId } : { provider };
    if (recordRecent(this.modelShortlists, key, modelId)) this.shortlistChanged(key);
  }

  private writeModelListStore(): Promise<void> {
    const snapshot = new Map(this.modelListCache);
    this.modelListWrites = this.modelListWrites
      .then(() => saveModelListStore(this.modelListStorePath, snapshot))
      .catch((error) => {
        log('error', `failed to write ${this.modelListStorePath}: ${String(error)}`);
      });
    return this.modelListWrites;
  }

  /**
   * Install (or clear) a session's fallback chain, always starting back at
   * its primary entry. Called fresh on every create/resume, mirroring how
   * `attach()` clears `statusDetail`/`resumeRefusals` on every attach: a
   * client resupplies profileFallbacks (secrets included) on each call, since
   * the daemon keeps none of it past this map.
   */
  private applyProfileChain(
    sessionId: string,
    chain: ProfileFallbackEntry[] | undefined,
    solo?: ProfileFallbackEntry,
  ): void {
    this.soloProfiles.delete(sessionId);
    this.profileHistoryEntries.delete(sessionId);
    this.bufferedTurns.delete(sessionId);
    // A queue left behind by a switch that failed on every terminal path
    // (see describeUndeliveredSends) must not survive into this run: left
    // alone, a later quota switch's flush would deliver a stale turn from
    // the previous failed run and install it as bufferedTurns — a ghost
    // turn from a dead run replayed on the next hop.
    this.pendingSendsDuringSwitch.delete(sessionId);
    // Same reasoning as the queue above: an abandon from a switch that never
    // finished (interrupt raced a terminal failure) must not silently apply
    // to a later run's switch under the same session id.
    this.abandonedSwitches.delete(sessionId);
    if (chain === undefined) {
      this.profileChains.delete(sessionId);
      this.profileChainIndex.delete(sessionId);
      if (solo !== undefined) {
        this.soloProfiles.set(sessionId, solo);
        // Profile identity is independent of quota fallback configuration.
        // Persist only the ID so cold sessions retain their selected label.
        this.profileFallbackStore.set(sessionId, { activeProfileId: solo.profile.id, profileHistory: [] });
        void this.writeProfileFallbackStore();
      } else {
        // An explicit unprofiled launch clears any previous profile identity.
        this.forgetPersistedProfileFallback(sessionId);
      }
      return;
    }
    this.profileChains.set(sessionId, chain);
    this.profileChainIndex.set(sessionId, 0);
    // Persist the primary as active right away, not only on a later quota
    // switch: profileChains/profileChainIndex live in memory only, so a
    // session that runs on its primary profile for its whole life would
    // otherwise report no activeProfileId at all once this daemon restarts,
    // despite a chain having been configured for it. History resets to
    // empty here, matching the in-memory clear above and the client
    // resupplying profileFallbacks fresh on every create/resume — nothing
    // from a run before this one is kept. Only ids and prose land here,
    // never a secret: profileChains itself never reaches this store.
    const primary = chain[0];
    if (primary !== undefined) {
      this.profileFallbackStore.set(sessionId, {
        activeProfileId: primary.profile.id,
        profileHistory: [],
      });
      void this.writeProfileFallbackStore();
    }
  }

  /**
   * Drop every piece of per-session fallback-chain bookkeeping, secrets
   * included — called at each point a session genuinely goes away
   * (publishRemoved, stopRunnersUnder), as opposed to applyProfileChain's
   * partial clear on every create/resume, which deliberately leaves
   * profileChains/profileChainIndex/runnerEpoch alone for a session still
   * live. Left uncalled here, a chain's secrets (see profileChains' own doc
   * comment on why they may never persist past this daemon's memory) and the
   * rest of these maps would keep growing for as long as the daemon runs,
   * well past the life of the session that put them there.
   */
  private clearFallbackChainState(sessionId: string): void {
    this.profileChains.delete(sessionId);
    this.soloProfiles.delete(sessionId);
    this.profileChainIndex.delete(sessionId);
    this.profileHistoryEntries.delete(sessionId);
    this.bufferedTurns.delete(sessionId);
    this.runnerFresh.delete(sessionId);
    this.runnerEpoch.delete(sessionId);
    this.liveSubagentModel.delete(sessionId);
    this.pendingSendsDuringSwitch.delete(sessionId);
    this.quotaFailureInFlight.delete(sessionId);
    this.abandonedSwitches.delete(sessionId);
  }

  /**
   * Switch an attached runner's model. The one code path both
   * sessions.setModel and a resume()-with-model call on an already-attached
   * session (see resume()'s early return) use, so the two fail or succeed
   * identically instead of the resume path silently dropping an unsupported
   * switch.
   */
  private async setRunnerModel(sessionId: string, runner: Runner, model: string): Promise<void> {
    if (runner.setModel === undefined) {
      throw new RpcError(
        RpcErrorCodes.NotAttached,
        `session ${sessionId}'s ${runner.kind} runner does not support model switching`,
      );
    }
    await runner.setModel(model);
    const context = this.runnerContext.get(sessionId);
    if (context !== undefined) {
      this.recordRecentModel(context.provider, context.profileId, model);
    } else {
      const session = await this.findSessionAnywhere(sessionId);
      this.recordRecentModel(session?.provider ?? 'claude', session?.activeProfileId, model);
    }
  }

  /**
   * One resume per session at a time: a second resume for a session whose
   * first is still launching waits for it, then takes the already-attached
   * path, so it cannot issue a credential that revokes the first runner's.
   */
  private async resume(
    sessionId: string,
    params?: Pick<
      RpcRequestMap['sessions.resume']['params'],
      'profile' | 'profileSecret' | 'profileFallbacks' | 'env' | 'model'
    >,
  ): Promise<{ ok: true }> {
    const inFlight = this.resumesInFlight.get(sessionId);
    if (inFlight !== undefined) {
      await inFlight.catch(() => undefined);
      return this.resume(sessionId, params);
    }
    const launch = this.resumeOnce(sessionId, params);
    this.resumesInFlight.set(sessionId, launch);
    try {
      return await launch;
    } finally {
      if (this.resumesInFlight.get(sessionId) === launch) this.resumesInFlight.delete(sessionId);
    }
  }

  private async resumeOnce(
    sessionId: string,
    params?: Pick<
      RpcRequestMap['sessions.resume']['params'],
      'profile' | 'profileSecret' | 'profileFallbacks' | 'env' | 'model'
    >,
  ): Promise<{ ok: true }> {
    const existingRunner = this.runners.get(sessionId);
    if (existingRunner !== undefined) {
      // A runner already attached elsewhere (another window/client won the
      // race to resume this session first) still needs a picked model
      // applied — otherwise the pick is silently dropped, since nothing
      // else here re-reads params.model once this early return fires.
      if (params?.model !== undefined && this.runnerState.get(sessionId)?.model !== params.model) {
        await this.setRunnerModel(sessionId, existingRunner, params.model);
      }
      return { ok: true };
    }
    const envProblems = validateEnvironment(params?.env, 'Session environment');
    if (envProblems.length > 0) throw new RpcError(RpcErrorCodes.InvalidParams, envProblems.join(' '));
    const session = await this.findSessionAnywhere(sessionId);
    if (session === undefined) {
      throw new RpcError(RpcErrorCodes.SessionNotFound, `session ${sessionId} not found`);
    }
    // One live driver per session: refuse while something else owns it.
    //
    // A background agent is the case worth naming separately (B12). The claude
    // CLI refuses `--resume` for a session a bg agent holds, and it refuses it
    // inside the spawned process, moments after query() has been handed back —
    // far too late for the resume RPC to report. So the refusal is decided
    // here instead, from the same evidence the CLI's own guard reads: the live
    // session record's kind. Nothing parses the CLI's message.
    const external = this.observer.lookup(sessionId);
    if (external !== undefined && isBackgroundDriver(external)) {
      throw await this.refuseResume(sessionId, backgroundAgentBusyReason(sessionId, external));
    }
    if (external?.source === 'process' && external.status === 'running') {
      throw await this.refuseResume(
        sessionId,
        `session ${sessionId} is busy in another process (pid ${external.pid ?? '?'})`,
      );
    }
    if (session.project.rootPath === UNKNOWN_PROJECT_ROOT) {
      throw new RpcError(RpcErrorCodes.InternalError, `session ${sessionId} has no known cwd`);
    }

    const provider = session.provider ?? 'claude';
    const resumeCwd = resolveResumeCwd(session);
    if ('missing' in resumeCwd) {
      throw new RpcError(RpcErrorCodes.InternalError, missingCwdMessage(sessionId, resumeCwd.missing));
    }
    const start: RunnerStartOptions = { sessionId, cwd: resumeCwd.cwd };
    // Carry the transcript-recorded permission mode into the runner so a cold
    // session resumes in the mode it was left in, not the substrate default.
    if (session.permissionMode !== undefined) start.permissionMode = session.permissionMode;
    // A resumed session comes back under a profile only when the client sends
    // it again — the daemon never keeps the secret. The model is not defaulted
    // from the profile here: the session already has one on record. An
    // explicit `model` (e.g. a pick made while the session had no live runner)
    // is the one exception — it is carried into both the resolved profile
    // (so a profiled resume's primaryModel reflects it) and the runner start
    // options directly, the same override sessions.create makes.
    const copilotContext = await this.prepareCopilotLaunch(provider, params?.profile);
    // Everything from issuing the credential to a successful attach: a throw
    // before the runner is attached revokes the credential (attach() does so
    // itself for its own failures).
    try {
      const copilotCredential =
        copilotContext !== undefined ? await this.copilotTransport.issue(sessionId) : undefined;
      const resolvedProfile = this.resolveRequestedProfile(
        provider,
        params?.profile,
        params?.profileSecret,
        params?.model,
        params?.env,
        copilotContext !== undefined && copilotCredential !== undefined
          ? { context: copilotContext, credential: copilotCredential }
          : undefined,
      );
      if (resolvedProfile !== undefined) start.profile = resolvedProfile;
      if (params?.model !== undefined) start.model = params.model;
      // Validated up front, alongside the primary profile, and installed before
      // attach() so a quota failure on the very first turn has a chain to fall
      // back through from the start.
      const chain = this.validateFallbackChain(
        provider,
        params?.profile,
        params?.profileSecret,
        params?.profileFallbacks,
        params?.env,
      );
      this.applyProfileChain(
        sessionId,
        chain,
        params?.profile !== undefined
          ? soloProfileEntry(params.profile, params.profileSecret, params.env)
          : undefined,
      );
      try {
        await this.attach(sessionId, start, provider, params?.profile?.id);
      } catch (error) {
        this.applyProfileChain(sessionId, undefined);
        throw error;
      }
    } catch (error) {
      this.copilotTransport.release(sessionId);
      throw error;
    }
    if (params?.model !== undefined) this.recordRecentModel(provider, params.profile?.id, params.model);
    await this.broadcastSessionStatus(sessionId, 'idle');
    return { ok: true };
  }

  /**
   * Turn down a resume and make sure the user can read why. The RPC error
   * alone only reaches whoever asked; the reason also goes onto the session
   * record through B13's statusDetail channel, so the chat banner and the
   * status-dot tooltip say the same thing to anyone looking at the row.
   *
   * The id is remembered so the reason can be withdrawn again: a refusal
   * describes a condition outside this daemon, and when the observer reports
   * that condition gone the banner has to go with it rather than sit there
   * describing a job that finished an hour ago.
   */
  private async refuseResume(sessionId: string, reason: string): Promise<RpcError> {
    this.statusDetail.set(sessionId, reason);
    this.resumeRefusals.add(sessionId);
    log('error', `resume refused for session ${sessionId}: ${reason}`);
    await this.pushSessionUpdate(sessionId);
    return new RpcError(RpcErrorCodes.SessionBusyElsewhere, reason);
  }

  /**
   * Drop refusal reasons whose condition has lifted. Called on every observer
   * change, so the banner clears as soon as the job stops owning the session —
   * without waiting for the user to try resuming again.
   */
  private clearSettledRefusals(): string[] {
    const cleared: string[] = [];
    for (const sessionId of [...this.resumeRefusals]) {
      const external = this.observer.lookup(sessionId);
      const stillBusy =
        external !== undefined &&
        (isBackgroundDriver(external) ||
          (external.source === 'process' && external.status === 'running'));
      if (stillBusy) continue;
      this.resumeRefusals.delete(sessionId);
      this.statusDetail.delete(sessionId);
      cleared.push(sessionId);
    }
    return cleared;
  }

  private async create(
    params: RpcRequestMap['sessions.create']['params'],
  ): Promise<RpcRequestMap['sessions.create']['result']> {
    const provider = params.provider ?? 'claude';
    if (provider !== 'claude' && provider !== 'codex') {
      throw new RpcError(
        RpcErrorCodes.InvalidParams,
        `unsupported agent provider: ${JSON.stringify(params.provider)}`,
      );
    }
    // Before any worktree gets created, so a bad mode costs nothing.
    if (params.permissionMode !== undefined) assertSupportedPermissionMode(params.permissionMode);
    const envProblems = validateEnvironment(params.env, 'Session environment');
    if (envProblems.length > 0) throw new RpcError(RpcErrorCodes.InvalidParams, envProblems.join(' '));
    // Resolve the profile up front for the same reason: a malformed profile
    // costs nothing, and the secret is reduced to launch settings here and
    // never stored. The summary logs variable names only, never values.
    // A copilot-proxy profile is checked and its proxy started here, but its
    // credential is issued only once the session id exists, below.
    const copilotContext = await this.prepareCopilotLaunch(provider, params.profile);
    let resolvedProfile =
      copilotContext !== undefined
        ? undefined
        : this.resolveRequestedProfile(provider, params.profile, params.profileSecret, params.model, params.env);
    const fallbackChain = this.validateFallbackChain(
      provider,
      params.profile,
      params.profileSecret,
      params.profileFallbacks,
      params.env,
    );
    let cwdIsDir = false;
    try {
      cwdIsDir = statSync(params.cwd).isDirectory();
    } catch {
      // fall through to the error below
    }
    if (!cwdIsDir) {
      throw new RpcError(RpcErrorCodes.InternalError, `cwd is not a directory: ${params.cwd}`);
    }
    let cwd = params.cwd;
    let worktree: WorktreeInfo | undefined;
    if (params.worktree === true) {
      try {
        worktree = await createWorktree(params.cwd);
      } catch (error) {
        throw new RpcError(RpcErrorCodes.InternalError, `worktree creation failed: ${String(error)}`);
      }
      cwd = worktree.path;
    }
    if (provider === 'codex') {
      // Codex assigns the thread id in thread/start, and does not write a
      // resumable rollout until the first turn. Start one live runner directly
      // and replace this temporary key with the id it returns; starting through
      // a short-lived catalog process and then resuming would fail with
      // "no rollout found" before the user had a chance to send anything.
      const temporaryId = randomUUID();
      const start: RunnerStartOptions = { sessionId: temporaryId, cwd, fresh: true };
      const codexModel = params.model ?? resolvedProfile?.primaryModel;
      if (codexModel !== undefined) start.model = codexModel;
      if (params.permissionMode !== undefined) start.permissionMode = params.permissionMode;
      if (resolvedProfile !== undefined) start.profile = resolvedProfile;
      this.applyProfileChain(
        temporaryId,
        fallbackChain,
        params.profile !== undefined ? soloProfileEntry(params.profile, params.profileSecret, params.env) : undefined,
      );
      let sessionId: string;
      try {
        sessionId = await this.attach(temporaryId, start, 'codex', params.profile?.id);
      } catch (error) {
        this.applyProfileChain(temporaryId, undefined);
        throw error;
      }
      this.freshCodexThreads.add(sessionId);
      const session: Session = {
        sessionId,
        provider: 'codex',
        project: { rootPath: cwd, name: basename(cwd) },
        title: 'New Codex session',
        status: 'idle',
        liveness: 'attached',
        origin: 'sessionplane',
        lastActivityAt: new Date().toISOString(),
        transcriptPath: `codex:${sessionId}`,
      };
      if (worktree !== undefined) {
        session.worktreePath = worktree.path;
        session.gitBranch = worktree.branch;
        session.repoRootPath = worktree.repoRoot;
      } else {
        applyExistingWorktree(session, cwd);
      }
      if (codexModel !== undefined) session.model = codexModel;
      this.created.set(sessionId, session);
      const decorated = this.decorate(session);
      this.publish(decorated);
      return { session: decorated };
    }
    const sessionId = randomUUID();
    let session: Session;
    // A throw between issuing the credential and a successful attach revokes
    // it (attach() does so itself for its own failures).
    try {
      if (copilotContext !== undefined) {
        resolvedProfile = this.resolveRequestedProfile(
          provider,
          params.profile,
          params.profileSecret,
          params.model,
          params.env,
          { context: copilotContext, credential: await this.copilotTransport.issue(sessionId) },
        );
      }
      session = {
        sessionId,
        provider: 'claude',
        project: { rootPath: cwd, name: basename(cwd) },
        title: 'New session',
        status: 'idle',
        liveness: 'attached',
        origin: 'sessionplane',
        lastActivityAt: new Date().toISOString(),
        transcriptPath: transcriptPathFor(this.env.claudeDir, cwd, sessionId),
      };
      // repoRootPath only for worktree sessions: cold sessions derive it from
      // the same lookup, so setting it for a plain repo would group the session
      // differently before and after the transcript appears.
      if (worktree !== undefined) {
        session.worktreePath = worktree.path;
        session.gitBranch = worktree.branch;
        session.repoRootPath = worktree.repoRoot;
      } else {
        applyExistingWorktree(session, cwd);
      }
      const claudeModel = params.model ?? resolvedProfile?.primaryModel;
      if (claudeModel !== undefined) session.model = claudeModel;
      this.created.set(sessionId, session);

      const start: RunnerStartOptions = { sessionId, cwd, fresh: true };
      if (claudeModel !== undefined) start.model = claudeModel;
      if (params.permissionMode !== undefined) start.permissionMode = params.permissionMode;
      if (resolvedProfile !== undefined) start.profile = resolvedProfile;
      this.applyProfileChain(
        sessionId,
        fallbackChain,
        params.profile !== undefined ? soloProfileEntry(params.profile, params.profileSecret, params.env) : undefined,
      );
      try {
        await this.attach(sessionId, start, 'claude', params.profile?.id);
      } catch (error) {
        this.created.delete(sessionId);
        this.applyProfileChain(sessionId, undefined);
        throw error;
      }
    } catch (error) {
      this.copilotTransport.release(sessionId);
      throw error;
    }
    // `created` holds the undecorated record; what goes out is decorated, so a
    // new row reads the same as it will on the next list refresh.
    const decorated = this.decorate(session);
    this.publish(decorated);
    return { session: decorated };
  }

  /**
   * Branch a session: the SDK copies the source transcript (optionally sliced
   * at atUuid, inclusive) into a new session file in the same project
   * directory, remapping message uuids. The fork gets no runner here; the
   * first send resumes it through the ordinary sessions.resume path.
   */
  /**
   * The settings chain a session's runner resolves, read from disk now, plus
   * the attached runner's in-memory model/mode facts. Sessions living in a
   * managed worktree resolve against the worktree, which carries its own
   * .claude directory.
   */
  private async sessionSettings(
    sessionId: string,
  ): Promise<RpcRequestMap['sessions.settings']['result']> {
    const session = await this.findSessionAnywhere(sessionId);
    if (session === undefined) {
      throw new RpcError(RpcErrorCodes.SessionNotFound, `session ${sessionId} not found`);
    }
    if (session.provider === 'codex') {
      const overrides: RpcRequestMap['sessions.settings']['result']['overrides'] = {};
      const state = this.runnerState.get(sessionId);
      if (state?.model !== undefined) overrides.model = state.model;
      if (state?.permissionMode !== undefined) overrides.permissionMode = state.permissionMode;
      return { cwd: session.project.rootPath, applicable: false, reason: 'Settings inspection applies to Claude sessions only.', entries: [], overrides };
    }
    const cwd = session.worktreePath ?? session.project.rootPath;
    const { entries } = await readEffectiveSettings(cwd, this.env.claudeDir);
    const state = this.runnerState.get(sessionId);
    const overrides: RpcRequestMap['sessions.settings']['result']['overrides'] = {};
    if (state?.model !== undefined) overrides.model = state.model;
    if (state?.permissionMode !== undefined) overrides.permissionMode = state.permissionMode;
    return { cwd, entries, overrides };
  }

  /**
   * Files under a session's working directory matching a mention query.
   *
   * The directory walked is `project.rootPath`, which is the session's own
   * working directory — the transcript's recorded cwd for a cold session, the
   * cwd it was created with for a live one, and for a worktree session the
   * directory inside the worktree rather than the repo root. It is never the
   * client's open folder, which is the whole point of answering here: the
   * path the picker inserts has to be one the agent can resolve from where it
   * runs.
   *
   * `worktreePath` is deliberately not used: it truncates to the worktree
   * root, so a session started in a subdirectory of a worktree would be
   * searched from the wrong place and its mentions would not resolve.
   *
   * A session whose project directory was never recorded has nothing to walk
   * and answers with no matches rather than an error; the picker shows an
   * empty list, which is the truth for it.
   */
  private async searchFiles(
    params: RpcRequestMap['files.search']['params'],
  ): Promise<RpcRequestMap['files.search']['result']> {
    const limit = params.limit ?? FILE_SEARCH_LIMIT;
    if (!Number.isInteger(limit) || limit < 1) {
      throw new RpcError(
        RpcErrorCodes.InvalidParams,
        `limit must be a positive integer, got ${JSON.stringify(params.limit)}`,
      );
    }
    const session = await this.findSessionAnywhere(params.sessionId);
    if (session === undefined) {
      throw new RpcError(RpcErrorCodes.SessionNotFound, `session ${params.sessionId} not found`);
    }
    const cwd = session.project.rootPath;
    if (cwd === UNKNOWN_PROJECT_ROOT) return { files: [], truncated: false, limit };
    return this.files.search(cwd, params.query, { limit });
  }

  /**
   * Full-text search across the store, superseding whatever this connection
   * had in flight. The reply carries measured stats, so a client can state
   * exactly how much of the store the answer covers instead of implying it
   * covered all of it.
   */
  private async requestCodex(method: string, params: unknown): Promise<unknown> {
    const transport = this.codexPool.lease();
    try { await transport.connect(); return await transport.request(method, params); }
    finally { transport.close(); }
  }

  private async searchTranscripts(
    connection: Connection,
    params: RpcRequestMap['sessions.search']['params'],
  ): Promise<RpcRequestMap['sessions.search']['result']> {
    connection.search?.abort();
    const controller = new AbortController();
    connection.search = controller;
    try {
      if (params.scope?.sessionIds?.length === 1) {
        const session = await this.findSessionAnywhere(params.scope.sessionIds[0]!);
        if (session?.provider === 'codex') return await searchCodexSession(
          (method, p) => this.requestCodex(method, p), session, params, controller.signal);
      }
      const claude = await this.search.search(params, controller.signal);
      if (this.sessions.codexCatalog === undefined) return claude;
      try {
        const codex = await searchCodex((method, p) => this.requestCodex(method, p), params, controller.signal);
        return mergeProviderSearch(claude, codex, params.maxHits);
      } catch (error) {
        if (error instanceof SearchAbortedError) throw error;
        return {...claude, stats: {...claude.stats, truncated: true}, warnings: [`Codex search unavailable: ${String(error)}`]};
      }
    } catch (error) {
      if (error instanceof SearchAbortedError) {
        throw new RpcError(RpcErrorCodes.SearchSuperseded, error.message);
      }
      if (error instanceof SearchParamsError) {
        throw new RpcError(RpcErrorCodes.InvalidParams, error.message);
      }
      throw error;
    } finally {
      if (connection.search === controller) connection.search = undefined;
    }
  }

  private async fork(
    params: RpcRequestMap['sessions.fork']['params'],
  ): Promise<RpcRequestMap['sessions.fork']['result']> {
    const source = await this.findSessionAnywhere(params.sessionId);
    if (source === undefined) {
      throw new RpcError(RpcErrorCodes.SessionNotFound, `session ${params.sessionId} not found`);
    }
    if (source.provider === 'codex') {
      throw new RpcError(RpcErrorCodes.InvalidParams, 'forking Codex sessions is not supported yet');
    }
    if (source.project.rootPath === UNKNOWN_PROJECT_ROOT) {
      throw new RpcError(
        RpcErrorCodes.InternalError,
        `session ${params.sessionId} has no known project directory to fork into`,
      );
    }
    if (!existsSync(source.transcriptPath)) {
      // Freshly created sessions live in the created map until their first
      // transcript line lands; there is nothing on disk to copy yet.
      throw new RpcError(
        RpcErrorCodes.InvalidParams,
        `session ${params.sessionId} has no transcript yet`,
      );
    }
    const forkOptions: { upToMessageId?: string } = {};
    if (params.atUuid !== undefined) {
      // Check the fork point here rather than interpreting an SDK failure:
      // a uuid absent from the transcript is a bad request, not an internal
      // error. The resolved point may sit past atUuid when slicing at atUuid
      // would leave a tool_use without its tool_result.
      const point = await resolveForkPoint(source.transcriptPath, params.atUuid);
      if (!point.found) {
        throw new RpcError(
          RpcErrorCodes.InvalidParams,
          `message ${params.atUuid} is not in session ${params.sessionId}`,
        );
      }
      if (point.upToMessageId !== undefined) forkOptions.upToMessageId = point.upToMessageId;
    }
    const { sessionId } = await this.forkFn(params.sessionId, forkOptions);

    // The fork's transcript exists as soon as forkFn resolves, but the list
    // cache predates it.
    this.sessions.invalidate();
    const base: Session =
      (await this.sessions.findSession(sessionId)) ?? this.synthesizeFork(source, sessionId);
    const session = this.decorate(base);
    this.publish(session);
    return { session };
  }

  /**
   * A fork record for the window where the store has not yet picked the new
   * transcript up. It mirrors the source's project placement; the stored
   * record supersedes it on the next list refresh. The SDK writes the fork
   * next to the source transcript, so the path derives from the source's
   * transcript directory rather than re-mangling the project cwd (the two can
   * disagree for relocated sessions).
   */
  private synthesizeFork(source: Session, sessionId: string): Session {
    const transcriptPath =
      source.transcriptPath.length > 0
        ? join(dirname(source.transcriptPath), `${sessionId}.jsonl`)
        : transcriptPathFor(this.env.claudeDir, source.project.rootPath, sessionId);
    const session: Session = {
      sessionId,
      project: source.project,
      title: `${source.title}${FORK_TITLE_SUFFIX}`,
      // No runner is attached to a fresh fork; 'done' is what the store
      // reports for a cold transcript with no live driver.
      status: 'done',
      liveness: 'cold',
      lastActivityAt: new Date().toISOString(),
      transcriptPath,
    };
    if (source.model !== undefined) session.model = source.model;
    if (source.gitBranch !== undefined) session.gitBranch = source.gitBranch;
    if (source.worktreePath !== undefined) session.worktreePath = source.worktreePath;
    if (source.repoRootPath !== undefined) session.repoRootPath = source.repoRootPath;
    return session;
  }

  /** Resolve the repo root for an RPC repoPath, or fail with an RpcError. */
  private async requireRepoRoot(repoPath: string): Promise<string> {
    const repoRoot = await gitRepoRoot(repoPath);
    if (repoRoot === undefined) {
      throw new RpcError(RpcErrorCodes.InternalError, `not a git repository: ${repoPath}`);
    }
    return repoRoot;
  }

  private async listWorktrees(
    repoPath: string,
  ): Promise<RpcRequestMap['worktrees.list']['result']> {
    const repoRoot = await this.requireRepoRoot(repoPath);
    const entries = await listWorktrees(repoRoot);
    // Known sessions (stored + freshly created) whose cwd lies inside a worktree.
    const sessions = await this.sessions.listSessions();
    for (const session of this.created.values()) {
      if (!sessions.some((s) => s.sessionId === session.sessionId)) sessions.push(session);
    }
    const worktrees = entries.map((entry) => ({
      ...entry,
      sessionIds: sessions
        .filter(
          (s) =>
            s.project.rootPath === entry.path || s.project.rootPath.startsWith(entry.path + sep),
        )
        .map((s) => s.sessionId),
    }));
    return { worktrees };
  }

  /**
   * Stop and detach every live runner whose session cwd lies inside
   * worktreePath, so worktree removal never pulls the directory out from
   * under a running session. Exited runners broadcast their final status
   * through the usual onStatus path.
   */
  private async stopRunnersUnder(worktreePath: string): Promise<void> {
    const target = resolve(worktreePath);
    // A session between handleQuotaFailure removing its old runner and the
    // replacement one's attach() completing has no entry in `this.runners`
    // at all, so the loop below would not see it even though its cwd may
    // lie under `target` — the caller (worktrees.remove) removes the
    // directory on disk right after this method returns, so missing it here
    // means the pending attach() can start a fresh subprocess with cwd
    // pointing into a directory that no longer exists. Wait each such
    // switch out before deciding what needs stopping, so the loop below
    // always sees its outcome: the replacement runner if it succeeded, or
    // nothing if it failed (the session already ended in error, and there
    // is nothing left under this cwd to stop).
    for (const sessionId of [...this.quotaFailureInFlight]) {
      if (this.runners.has(sessionId)) continue;
      const switching = await this.findSessionAnywhere(sessionId);
      if (switching === undefined) continue;
      const switchingCwd = resolve(switching.project.rootPath);
      if (switchingCwd !== target && !switchingCwd.startsWith(target + sep)) continue;
      await this.waitForQuotaSwitch(sessionId);
    }
    for (const [sessionId, runner] of [...this.runners]) {
      const session = await this.findSessionAnywhere(sessionId);
      if (session === undefined) continue;
      const cwd = resolve(session.project.rootPath);
      if (cwd !== target && !cwd.startsWith(target + sep)) continue;
      await this.stopAndForgetRunner(sessionId, runner);
    }
  }

  /**
   * Stops a runner and clears everything the daemon holds about it.
   * stop() normally emits 'exited', which already detaches the runner; the
   * deletes are defensive for runners that exit without the event. The
   * overlay goes with the runner: facts like the task list describe a live
   * runner, and one left behind here would keep being broadcast.
   */
  private async stopAndForgetRunner(sessionId: string, runner: Runner): Promise<void> {
    await runner.stop().catch(() => undefined);
    this.copilotTransport.release(sessionId);
    this.runners.delete(sessionId);
    this.runnerContext.delete(sessionId);
    this.runnerState.delete(sessionId);
    this.runnerStatusSince.delete(sessionId);
    this.dropPendingPermissions(sessionId);
    this.clearFallbackChainState(sessionId);
  }

  /**
   * True when the session has an attached runner that is idle (no turn, no
   * running background task) and nothing else holds it: no pending
   * permission, no profile switch or interrupt-and-send in flight, and no
   * subscribed client.
   */
  private isIdleReleasable(sessionId: string): boolean {
    const runner = this.runners.get(sessionId);
    if (runner === undefined || runner.status !== 'idle' || runner.turnActive === true) return false;
    if ((this.pendingPermissions.get(sessionId)?.size ?? 0) > 0) return false;
    if (this.quotaFailureInFlight.has(sessionId) || this.interruptSends.has(sessionId)) return false;
    for (const connection of this.connections) {
      if (connection.subscriptions.has(sessionId)) return false;
    }
    return true;
  }

  /** Stops an idle, unreferenced runner; the session stays on disk and resumes on demand. */
  private async releaseIdleRunner(sessionId: string, idleMs: number): Promise<void> {
    const runner = this.runners.get(sessionId);
    if (runner === undefined) return;
    log('info', `idle release: stopping runner for session ${sessionId} after ${Math.round(idleMs / 1000)}s idle`);
    await this.stopAndForgetRunner(sessionId, runner);
  }

  /** The store knows sessions with transcripts; `created` covers new ones before their first send. */
  private async findSessionAnywhere(sessionId: string): Promise<Session | undefined> {
    const stored = await this.sessions.findSession(sessionId);
    if (stored !== undefined) {
      // The transcript materialized; the placeholder record is obsolete.
      this.created.delete(sessionId);
      return stored;
    }
    return this.created.get(sessionId);
  }

  /**
   * The base record a driver-reported status broadcast decorates. B25's fix:
   * while a runner is attached, its status flaps (starting/running/idle/
   * needs-input, ...) are the hot repeated path — the one `sessions.send` to
   * 'running' latency was measured against — and every one of them replaces
   * `decorated.status` outright via decorate()'s statusOverride, so the base
   * record's own status is never consulted; only its cold fields (title,
   * diffStat, ...) ride along, and those are fine to answer from the last
   * published record instead of a fresh store enumeration.
   *
   * The moment the runner detaches (status 'exited' or 'error', which delete
   * it from `this.runners` before this runs) is different: decorate() falls
   * back to the base record's own `liveness` field when nothing live is
   * attached, and the last published record's liveness was 'attached' while
   * the runner was live. Answering that from lastPublished would broadcast a
   * detached session still marked 'attached' forever, since nothing else
   * revisits it — so detachment always takes the fresh disk read, which
   * toSession() always stamps 'cold'. This is a one-time cost per session
   * lifecycle, not a repeated one, so it does not reintroduce the stampede.
   *
   * Either branch falls through to findSessionAnywhere for a session this
   * daemon has never published (including a genuinely new one), so
   * first-visibility latency is unaffected.
   *
   * The trade-off: a known, still-attached session's cold fields (title,
   * diffStat baseline, gitBranch, turn counts, ...) can go stale for as long
   * as status flaps alone keep arriving, until something else re-reads the
   * store for it — a client's sessions.list, a reconnect, or the session's
   * own diffStat callback.
   */
  private async knownSession(sessionId: string): Promise<Session | undefined> {
    if (!this.runners.has(sessionId)) return this.findSessionAnywhere(sessionId);
    return this.lastPublished.get(sessionId) ?? (await this.findSessionAnywhere(sessionId));
  }

  private async attach(
    sessionId: string,
    start: RunnerStartOptions,
    provider: AgentProvider = 'claude',
    profileId?: string,
  ): Promise<string> {
    // Whatever the previous run spent is final; the run about to start reports
    // its own running total from zero. A previous run's failure is equally
    // finished: the session is being driven again, so the old reason goes.
    this.bankSessionCost(sessionId);
    if (start.profile?.copilotProxy === true) this.copilotRunSessions.add(sessionId);
    else this.copilotRunSessions.delete(sessionId);
    this.statusDetail.delete(sessionId);
    this.resumeRefusals.delete(sessionId);
    this.runnerFresh.set(sessionId, start.fresh === true);
    // The subagent designation this attach is actually launching under —
    // read back by handleQuotaFailure on a later hop instead of always
    // rederiving from the chain entry's declared default (see
    // liveSubagentModel's own doc comment).
    if (start.profile?.subagentModel !== undefined) {
      this.liveSubagentModel.set(sessionId, start.profile.subagentModel);
    } else {
      this.liveSubagentModel.delete(sessionId);
    }
    let activeSessionId = sessionId;
    // This attach() call's own generation. A runner superseded by a later
    // attach() for the same session id (the quota-switch path deletes the
    // old entry and attaches a new one) keeps firing events from its own
    // consume loop until its stop() completes; every callback below checks
    // this first so a stale event can neither delete the live runner's
    // bookkeeping nor apply its delta/cost/status to a session that has
    // already moved on. Deliberately not based on `this.runners` membership:
    // an errored runner is removed from that map immediately but can still
    // legitimately self-recover and report further status without going
    // through attach() again, and that must keep working.
    const epoch = ++this.nextRunnerEpoch;
    this.runnerEpoch.set(sessionId, epoch);
    const isLive = (): boolean => this.runnerEpoch.get(activeSessionId) === epoch;
    const factory = provider === 'codex' ? this.codexRunnerFactory : this.runnerFactory;
    const runner = factory({
      onNotice: (text) => {
        if (!isLive()) return;
        const item: ChatItem = { kind: 'system', subtype: 'provider-notice', id: `notice:${randomUUID()}`, text,
          timestamp: new Date().toISOString() };
        const notices = this.runnerNotices.get(activeSessionId) ?? [];
        notices.push(item);
        if (notices.length > 50) notices.shift();
        this.runnerNotices.set(activeSessionId, notices);
        for (const connection of this.connections) if (connection.subscriptions.has(activeSessionId)) {
          this.notify(connection, 'chat.append', { sessionId: activeSessionId, item, cursor: String(Date.now()) });
        }
      },
      onStatus: (status, detail, error, recoverable) => {
        if (!isLive()) return;
        // A quota-classified failure on a session with a fallback chain
        // configured is handled entirely by handleQuotaFailure — including
        // the detach/broadcast this closure would otherwise do below, either
        // for the profile it switches to or for the terminal "chain
        // exhausted" error — so it returns rather than falling through. A
        // session with no chain, or a non-quota failure, takes the unchanged
        // path: AC 5 (this task's own numbering) depends on that being a
        // plain equality check with no other branch able to intercept it.
        if (status === 'error' && classifyProviderError(error) === 'quota') {
          const chain = this.profileChains.get(activeSessionId);
          if (chain !== undefined) {
            void this.handleQuotaFailure(activeSessionId, provider, detail);
            return;
          }
        }
        // The detail is the only account of what went wrong that ever reaches
        // a user: it goes to the log for a post-mortem and onto the session
        // record for the chat panel to show. Any status other than 'error'
        // ends the error, so the stale reason goes with it.
        if (status === 'error') {
          // A substrate can fail with an empty message (a process that exits
          // non-zero having said nothing). Banner text reading "Session error:"
          // and then nothing is worse than saying there was no detail.
          const reason = detail === undefined || detail.trim() === '' ? 'no detail reported' : detail;
          this.statusDetail.set(activeSessionId, reason);
          log('error', `runner error on session ${activeSessionId}: ${reason}`);
        } else {
          this.statusDetail.delete(activeSessionId);
        }
        // 'error' normally means the substrate transport died (e.g. the SDK
        // consume loop threw); the runner is as gone as on 'exited', so detach
        // it and drop its overlay while still broadcasting the error status
        // below. A recoverable error (a failed turn on a live runner) stays
        // attached so permissions.respond, send and interrupt still reach it.
        const detach = status === 'exited' || (status === 'error' && recoverable !== true);
        const previous = this.runnerStatusSince.get(activeSessionId);
        if (provider === 'codex' && (previous?.status === 'running' || previous?.status === 'needs-input') &&
            (status === 'idle' || status === 'error' || status === 'exited')) {
          this.freshCodexThreads.delete(activeSessionId);
        }
        // A turn that finished (running -> idle) has nothing left to replay:
        // clearing the buffer here is what stops a LATER, unrelated quota
        // error — one arriving with no fresh sessions.send behind it, e.g. on
        // a reconnect — from re-executing an already-completed turn on the
        // next profile. Gated on the transition (not just `status === 'idle'`
        // on its own) because a runner also reports 'idle' the moment it
        // starts, before anything — including a just-installed replay — has
        // been sent to it; clearing unconditionally there would erase the
        // very buffer handleQuotaFailure's own attach() is mid-way through
        // restoring.
        if (status === 'idle' && previous?.status === 'running') {
          this.bufferedTurns.delete(activeSessionId);
        }
        if (previous === undefined || previous.status !== status) {
          this.runnerStatusSince.set(activeSessionId, { status, at: Date.now() });
        }
        if (status === 'exited' || status === 'error') {
          const pending = this.interruptSends.get(activeSessionId);
          if (pending?.runner === runner && !detach) {
            // The runner is still attached: the failed turn counts as the yield.
            pending.yielded = true;
            void this.releaseInterruptSend(activeSessionId, runner);
          } else if (pending?.runner === runner) {
            clearTimeout(pending.timeoutTimer);
            this.interruptSends.delete(activeSessionId);
            pending.reject(new Error('The interrupted session stopped before the replacement message could be sent.'));
          }
        }
        if (detach) {
          this.runners.delete(activeSessionId);
          this.runnerContext.delete(activeSessionId);
          // Runner facts (model, mode, context) describe a live runner only.
          this.runnerState.delete(activeSessionId);
          this.runnerStatusSince.delete(activeSessionId);
          this.runnerFresh.delete(activeSessionId);
          this.dropPendingPermissions(activeSessionId);
          // Ordinary exit only, not 'error': an error's whole point is to
          // tell the user which profile it happened on (AC 3), so
          // activeProfileId/profileHistory must survive it. A clean exit has
          // no such reader left. profileChains holds each entry's plaintext
          // secret, otherwise cleared only by
          // publishRemoved/stopRunnersUnder/close(); a session whose runner
          // simply exits (transcript stays on disk) would keep its chain and
          // every secret in daemon memory until the daemon dies. Safe to drop
          // here: sessions.resume already carries profileFallbacks, so a
          // client reopening the session re-supplies the chain.
          if (status === 'exited') {
            this.clearFallbackChainState(activeSessionId);
          }
          // Every detaching status, 'error' included: the runner is gone, so
          // its Copilot credential is revoked and the proxy linger can start.
          this.copilotTransport.release(activeSessionId);
        }
        this.idleRelease.evaluate(activeSessionId);
        void this.broadcastSessionStatus(activeSessionId, mapRunnerStatus(status));
        if (status === 'error' && !detach) this.jobCompletionDelivery?.request();
        if (status === 'idle') {
          const pending = this.interruptSends.get(activeSessionId);
          if (pending?.runner === runner) {
            pending.yielded = true;
            void this.releaseInterruptSend(activeSessionId, runner);
          }
        }
        if (status === 'idle') {
          const feed = this.feeds.get(activeSessionId);
          if (feed instanceof CodexFeed) void feed.refresh().catch(() => undefined);
          this.jobCompletionDelivery?.request();
        }
        // A finished turn changes title/context; refresh list caches lazily.
        this.sessions.invalidate();
      },
      onModelChanged: (model) => {
        if (isLive()) this.updateRunnerState(activeSessionId, { model });
      },
      onPermissionModeChanged: (mode) => {
        if (isLive()) this.updateRunnerState(activeSessionId, { permissionMode: mode });
      },
      onContextUsage: (usage) => {
        if (isLive()) this.updateRunnerState(activeSessionId, { contextUsage: usage });
      },
      onTasksChanged: (tasks) => {
        if (isLive()) {
          this.updateRunnerState(activeSessionId, { tasks });
          // The direct-task tracker is an invalidation trigger only; it cannot
          // authoritatively settle recursive provider identities.
          this.refreshTaskRootIfInterested(activeSessionId);
        }
      },
      onCostUsd: (costUsd) => {
        if (isLive() && !this.copilotRunSessions.has(activeSessionId)) this.noteSessionCost(activeSessionId, costUsd);
      },
      onDelta: (channel, textDelta) => {
        // Codex's incremental feed already publishes this text by item ID.
        // A second ephemeral stream would duplicate it in the transcript UI.
        if (provider === 'codex') return;
        if (isLive()) this.bufferDelta(activeSessionId, channel, textDelta);
      },
      onPermissionRequest: (request) => {
        if (!isLive()) return;
        // This lookup deliberately never refreshes/discovers: permission
        // delivery must retain its exact owning session/request route, and a
        // later observation must not resurrect or rewrite a pending request.
        const { task: _untrustedTask, taskProvenance: _untrustedProvenance, ...safeRequest } = request as typeof request & { task?: unknown; taskProvenance?: unknown };
        const task = this.taskService?.permissionTask(activeSessionId, provider, request.agentId);
        const enriched = {
          ...safeRequest,
          sessionId: activeSessionId,
          ...(task === undefined ? { taskProvenance: 'unresolved' as const } : { task, taskProvenance: 'verified' as const }),
        };
        let pending = this.pendingPermissions.get(activeSessionId);
        if (pending === undefined) {
          pending = new Map();
          this.pendingPermissions.set(activeSessionId, pending);
        }
        pending.set(request.requestId, enriched);
        this.idleRelease.evaluate(activeSessionId);
        for (const connection of this.connections) {
          this.notify(connection, 'permission.request', {
            request: enriched,
          });
        }
      },
      onPermissionResolved: (requestId) => {
        if (!isLive()) return;
        const pending = this.pendingPermissions.get(activeSessionId);
        // A runner that resolves a request as it dies can emit this after
        // dropPendingPermissions already announced the same request. Announce
        // only requests still on the books, so each is resolved once.
        if (pending === undefined || !pending.has(requestId)) return;
        pending.delete(requestId);
        if (pending.size === 0) this.pendingPermissions.delete(activeSessionId);
        this.idleRelease.evaluate(activeSessionId);
        for (const connection of this.connections) {
          this.notify(connection, 'permission.resolved', { sessionId: activeSessionId, requestId });
        }
      },
    });

    this.runners.set(sessionId, runner);
    this.runnerContext.set(sessionId, { provider, profileId });
    try {
      const providerSessionId = await runner.start(start);
      if (typeof providerSessionId === 'string' && providerSessionId !== sessionId) {
        this.runners.delete(sessionId);
        const state = this.runnerState.get(sessionId);
        if (state !== undefined) {
          this.runnerState.delete(sessionId);
          this.runnerState.set(providerSessionId, state);
        }
        // A status reported before the provider named the session keyed its
        // detail under the placeholder id; move it with the runner.
        const detail = this.statusDetail.get(sessionId);
        if (detail !== undefined) {
          this.statusDetail.delete(sessionId);
          this.statusDetail.set(providerSessionId, detail);
        }
        // A fallback chain installed under the placeholder id (applyProfileChain
        // runs before this call, since it must be in place for the very first
        // turn) moves with the runner, same reasoning as the detail above.
        const solo = this.soloProfiles.get(sessionId);
        if (solo !== undefined) {
          this.soloProfiles.delete(sessionId);
          this.soloProfiles.set(providerSessionId, solo);
        }
        const chain = this.profileChains.get(sessionId);
        if (chain !== undefined) {
          this.profileChains.delete(sessionId);
          this.profileChains.set(providerSessionId, chain);
          const index = this.profileChainIndex.get(sessionId);
          this.profileChainIndex.delete(sessionId);
          if (index !== undefined) this.profileChainIndex.set(providerSessionId, index);
          const history = this.profileHistoryEntries.get(sessionId);
          if (history !== undefined) {
            this.profileHistoryEntries.delete(sessionId);
            this.profileHistoryEntries.set(providerSessionId, history);
          }
        }
        // Both solo profiles and fallback chains persist their active identity;
        // move it when Codex assigns the actual thread ID.
        const persisted = this.profileFallbackStore.get(sessionId);
        if (persisted !== undefined) {
          this.profileFallbackStore.delete(sessionId);
          this.profileFallbackStore.set(providerSessionId, persisted);
          await this.writeProfileFallbackStore();
        }
        // The buffered turn a quota switch would replay is keyed the same
        // way the chain bookkeeping above is: under the placeholder id until
        // the provider names its own. Left unmoved, a switch across a remap
        // (Codex returns its own thread id from start()) would look the
        // buffered turn up under an id nothing is stored under any more and
        // silently drop the user's turn.
        const buffered = this.bufferedTurns.get(sessionId);
        if (buffered !== undefined) {
          this.bufferedTurns.delete(sessionId);
          this.bufferedTurns.set(providerSessionId, buffered);
        }
        const fresh = this.runnerFresh.get(sessionId);
        if (fresh !== undefined) {
          this.runnerFresh.delete(sessionId);
          this.runnerFresh.set(providerSessionId, fresh);
        }
        const liveSubagent = this.liveSubagentModel.get(sessionId);
        if (liveSubagent !== undefined) {
          this.liveSubagentModel.delete(sessionId);
          this.liveSubagentModel.set(providerSessionId, liveSubagent);
        }
        // This attach() call's own epoch, so isLive() keeps recognizing this
        // runner as current once activeSessionId (read below) points at the
        // provider's own id instead of the placeholder it started under.
        this.runnerEpoch.delete(sessionId);
        this.runnerEpoch.set(providerSessionId, epoch);
        activeSessionId = providerSessionId;
        this.runners.set(activeSessionId, runner);
        this.runnerContext.delete(sessionId);
        this.runnerContext.set(activeSessionId, { provider, profileId });
      }
    } catch (error) {
      this.copilotTransport.release(sessionId);
      this.runners.delete(sessionId);
      this.runnerContext.delete(sessionId);
      this.runnerFresh.delete(sessionId);
      this.liveSubagentModel.delete(sessionId);
      this.dropPendingPermissions(sessionId);
      log('error', `runner start failed on session ${sessionId}: ${describeError(error)}`);
      throw new RpcError(RpcErrorCodes.InternalError, `runner start failed: ${String(error)}`);
    }
    this.jobCompletionDelivery?.request();
    return activeSessionId;
  }

  /** Delivers a staged replacement only after the same runner actually yielded (decision 6.3.B, the wait-for-idle path). */
  private async releaseInterruptSend(sessionId: string, runner: Runner): Promise<void> {
    const pending = this.interruptSends.get(sessionId);
    if (pending === undefined || pending.runner !== runner || this.runners.get(sessionId) !== runner ||
        !pending.interruptConfirmed || !pending.yielded) return;
    clearTimeout(pending.timeoutTimer);
    this.interruptSends.delete(sessionId);
    this.deliverPendingReplacement(sessionId, runner, pending);
  }

  /**
   * Sends a staged interrupt-and-send replacement and resolves/rejects its
   * caller. Shared by the wait-for-idle path (releaseInterruptSend, decision
   * 6.3.B) and the send-after-ack path (decision 6.3.A), which calls this
   * directly once `interrupt()` resolves. The caller must already have
   * cleared the timeout and removed the pending entry from interruptSends.
   */
  private deliverPendingReplacement(sessionId: string, runner: Runner, pending: PendingInterruptSend): void {
    try {
      if (this.profileChains.has(sessionId)) {
        this.bufferedTurns.set(sessionId, {
          text: pending.text,
          ...(pending.attachments !== undefined ? { attachments: pending.attachments } : {}),
        });
      }
      traceRunnerSend('sessions.interruptAndSend', sessionId, pending.clientMessageId);
      runner.send(pending.text, pending.attachments);
      pending.resolve(pending.estimate === undefined ? { ok: true } : { ok: true, attachedTokens: pending.estimate });
    } catch (error) {
      pending.reject(error instanceof Error ? error : new Error(String(error)));
    } finally {
      // Releasing the replacement fence can leave an already-idle session
      // with no further status event (a rejected interrupt or failed send).
      // Completion delivery must recheck availability on that edge.
      this.jobCompletionDelivery?.request();
    }
  }

  private rejectInterruptSend(sessionId: string, message: string): void {
    const pending = this.interruptSends.get(sessionId);
    if (pending === undefined) return;
    clearTimeout(pending.timeoutTimer);
    this.interruptSends.delete(sessionId);
    pending.reject(new Error(message));
    this.jobCompletionDelivery?.request();
  }

  /**
   * A quota-classified failure on a session whose fallback chain has more
   * entries: reattach the same session id under the next entry capable of
   * serving both model designations, replaying the turn that was in flight.
   * Chain exhausted (nothing left that can serve both designations) ends in
   * one terminal error, doing the same detach/broadcast the ordinary error
   * path in attach()'s onStatus would have done for a session with no chain
   * — this method is the only place that runs instead of that path, so it
   * owns the same cleanup rather than leaving those maps stale.
   *
   * One attempt per profile, in order, no backoff: this is the whole of
   * TASK-31.4's scope here. Timeout/retry policy belongs to TASK-32.
   */
  private async handleQuotaFailure(
    sessionId: string,
    provider: AgentProvider,
    detail: string | undefined,
  ): Promise<void> {
    const chain = this.profileChains.get(sessionId);
    const index = this.profileChainIndex.get(sessionId) ?? 0;
    const current = chain?.[index];
    if (chain === undefined || current === undefined) return;
    // Two quota errors arriving close together for the same session (e.g. a
    // lagging status callback racing the one that triggered this call) must
    // not both read the same profileChainIndex and both attach a runner —
    // that would leave two live runners on one session id and send the
    // buffered turn twice. The second caller to arrive while a switch for
    // this session is still in flight is dropped; the switch already under
    // way will itself fail over again if it also errors. The same guard
    // covers a manual profiles.set switch too. switchProfile owns adding to
    // and removing from `quotaFailureInFlight` (see its own doc comment for
    // why that has to stay inside the same synchronous tail as attach() and
    // the turn replay, rather than in a `finally` here after awaiting it) —
    // this is a read-only check.
    if (this.quotaFailureInFlight.has(sessionId)) return;
    const reason = detail === undefined || detail.trim() === '' ? 'no detail reported' : detail;
    const state = this.runnerState.get(sessionId);
    const primaryModel = state?.model ?? current.profile.primaryModel;
    // The designation genuinely in effect, not the current entry's declared
    // default: after an earlier hop the two can differ (see
    // liveSubagentModel's doc comment), and translating from the wrong one
    // sends nextFallbackEntry looking for an equivalent of a model this
    // session was never actually running the subagent under.
    const subagentModel = this.liveSubagentModel.get(sessionId) ?? current.profile.subagentModel;
    const selection = nextFallbackEntry(chain, index, primaryModel, subagentModel);

    if (selection === undefined) {
      const exhausted =
        `provider fallback exhausted after ${chain.length} profile(s) in the chain, last on ` +
        `'${current.profile.id}': ${reason}`;
      this.failFallback(sessionId, exhausted + this.describeUndeliveredSends(sessionId));
      return;
    }

    const switchDetail =
      `Switched from provider profile '${current.profile.id}' to ` +
      `'${selection.entry.profile.id}' after quota exhaustion: ${reason}`;
    log('info', switchDetail);

    const result = await this.switchProfile(sessionId, provider, selection.entry, switchDetail, {
      index: selection.index,
      primaryModel: selection.primaryModel,
      subagentModel: selection.subagentModel,
      kind: 'quota',
    });
    if (!result.ok) {
      this.failFallback(sessionId, result.reason + this.describeUndeliveredSends(sessionId));
    }
  }

  /**
   * profiles.set: move a live, idle session onto a different provider
   * profile, or to no profile at all. Refused (RpcError, never queued)
   * unless the runner is idle and no quota switch is in flight — a manual
   * switch that arrives mid-quota-switch is dropped rather than stacked
   * behind it, matching handleQuotaFailure's own drop of a second quota
   * failure.
   *
   * The new chain (profiled target only) is the chosen profile followed by
   * `profileFallbacks` minus that profile, in the order given — the user's
   * choice is always the new head, never spliced into an existing chain.
   * Session-level env is not part of this RPC's params, so whatever the
   * currently active chain entry (if any) carries is reused for every new
   * entry, the same way a single `env` argument is shared across a whole
   * chain at sessions.create/resume.
   */
  private async setProfile(
    params: RpcRequestMap['profiles.set']['params'],
  ): Promise<RpcRequestMap['profiles.set']['result']> {
    const { sessionId } = params;
    const runner = this.runners.get(sessionId);
    if (runner === undefined) {
      throw new RpcError(RpcErrorCodes.NotAttached, `session ${sessionId} has no runner; resume first`);
    }
    if (this.quotaFailureInFlight.has(sessionId)) {
      throw new RpcError(
        RpcErrorCodes.SessionNotIdle,
        `session ${sessionId} cannot switch provider profile while a quota fallback switch is in flight`,
      );
    }
    if (runner.status !== 'idle' && runner.status !== 'error') {
      throw new RpcError(
        RpcErrorCodes.SessionNotIdle,
        `session ${sessionId} cannot switch provider profile while the runner is not idle`,
      );
    }

    // Claimed here, synchronously in the same tick as the two checks above,
    // rather than left to switchProfile's own claim further down: everything
    // between here and the call to switchProfile below — findSessionAnywhere,
    // profile/fallback validation — awaits or does enough work that a second
    // profiles.set (or a quota failure) for the same session could otherwise
    // run its own checks against a guard this call hasn't set yet, and both
    // proceed. `guardOwnedHere` tracks whether this call or switchProfile is
    // responsible for releasing it: once switchProfile is invoked, its own
    // try/finally (see its doc comment) owns the release, and the catch
    // below must leave the guard alone — by then a *later* call may already
    // have legitimately claimed it while this call's own post-switch
    // (finishProfileSwitch) awaits.
    this.quotaFailureInFlight.add(sessionId);
    let guardOwnedHere = true;
    try {
      const session = await this.findSessionAnywhere(sessionId);
      if (session === undefined) {
        throw new RpcError(RpcErrorCodes.SessionNotFound, `session ${sessionId} not found`);
      }
      const provider = session.provider ?? 'claude';

      const priorIndex = this.profileChainIndex.get(sessionId) ?? 0;
      const priorEntry = this.profileChains.get(sessionId)?.[priorIndex] ?? this.soloProfiles.get(sessionId);
      const priorEnv = priorEntry?.env;
      const priorProfile = priorEntry?.profile;
      const priorLabel = priorProfile?.id ?? 'no profile (CLI auth)';

      const state = this.runnerState.get(sessionId);
      // Same fallback handleQuotaFailure uses for the designation genuinely in
      // effect (see its own doc comment): a runner double or a substrate that
      // never reports a model-changed event leaves `state?.model` unset, and
      // the active chain entry's own declared default is the next best source
      // — better than treating a known-active profile as if none were active.
      const livePrimaryModel = state?.model ?? priorProfile?.primaryModel;
      const liveSubagentModel = this.liveSubagentModel.get(sessionId) ?? priorProfile?.subagentModel;

      if (params.profile === undefined) {
        const statusDetail =
          `Switched from provider profile '${priorLabel}' to no profile (CLI auth) by user request.`;
        this.applyProfileChain(sessionId, undefined);
        guardOwnedHere = false;
        const result = await this.switchProfile(sessionId, provider, undefined, statusDetail, {
          index: 0,
          ...(livePrimaryModel !== undefined ? { primaryModel: livePrimaryModel } : {}),
          kind: 'manual',
        });
        return this.finishProfileSwitch(sessionId, result);
      }

      const target = params.profile;
      const problems = validateProfile(target);
      if (!target.harnesses.includes(provider)) {
        problems.push(`Profile '${target.id}' does not serve the '${provider}' harness.`);
      }
      if (problems.length > 0) {
        throw new RpcError(RpcErrorCodes.InvalidParams, problems.join(' '));
      }
      await this.prepareCopilotLaunch(provider, target);
      for (const fallback of params.profileFallbacks ?? []) {
        const fallbackProblems = validateProfile(fallback.profile);
        if (!fallback.profile.harnesses.includes(provider)) {
          fallbackProblems.push(`Profile '${fallback.profile.id}' does not serve the '${provider}' harness.`);
        }
        if (fallbackProblems.length > 0) {
          throw new RpcError(RpcErrorCodes.InvalidParams, fallbackProblems.join(' '));
        }
      }

      const chosen: ProfileFallbackEntry = {
        profile: target,
        ...(params.profileSecret !== undefined ? { secret: params.profileSecret } : {}),
        ...(priorEnv !== undefined ? { env: priorEnv } : {}),
      };
      const restFallbacks: ProfileFallbackEntry[] = (params.profileFallbacks ?? [])
        .filter((fallback) => fallback.profile.id !== target.id)
        .map((fallback) => ({
          profile: fallback.profile,
          ...(fallback.profileSecret !== undefined ? { secret: fallback.profileSecret } : {}),
          ...(priorEnv !== undefined ? { env: priorEnv } : {}),
        }));
      const chain: ProfileFallbackEntry[] = [chosen, ...restFallbacks];

      const primaryTranslation = translateLiveModel(priorProfile, target, livePrimaryModel, target.primaryModel);
      const subagentTranslation = translateLiveModel(priorProfile, target, liveSubagentModel, target.subagentModel);
      const modelNote = primaryTranslation.usedLive
        ? `kept model '${primaryTranslation.model}'`
        : `started on '${target.id}''s primary model '${primaryTranslation.model}' ` +
          `(no catalog equivalent for '${livePrimaryModel ?? 'none'}')`;
      const statusDetail =
        `Switched from provider profile '${priorLabel}' to '${target.id}' by user request: ${modelNote}`;

      this.applyProfileChain(sessionId, chain);
      guardOwnedHere = false;
      const result = await this.switchProfile(sessionId, provider, chosen, statusDetail, {
        index: 0,
        primaryModel: primaryTranslation.model,
        subagentModel: subagentTranslation.model,
        kind: 'manual',
      });
      return this.finishProfileSwitch(sessionId, result);
    } catch (error) {
      if (guardOwnedHere) {
        this.quotaFailureInFlight.delete(sessionId);
        this.idleRelease.evaluate(sessionId);
      }
      throw error;
    }
  }

  /**
   * Turn a switchProfile result into profiles.set's RPC result, or throw. On
   * failure this also runs failFallback, the same terminal-error broadcast a
   * failed quota switch gets: the old runner is already gone by the time
   * switchProfile can fail this way, so the session needs the same visible
   * error state either caller leaves it in, on top of the RpcError this RPC
   * caller specifically needs.
   */
  private async finishProfileSwitch(
    sessionId: string,
    result: { ok: true; attachedSessionId: string } | { ok: false; reason: string },
  ): Promise<{ session: Session }> {
    if (!result.ok) {
      this.failFallback(sessionId, result.reason);
      throw new RpcError(RpcErrorCodes.InternalError, result.reason);
    }
    const base = await this.findSessionAnywhere(result.attachedSessionId);
    if (base === undefined) {
      throw new RpcError(
        RpcErrorCodes.SessionNotFound,
        `session ${result.attachedSessionId} not found after profile switch`,
      );
    }
    const decorated = this.decorate(base, 'idle');
    this.publish(decorated);
    return { session: decorated };
  }

  /**
   * Everything a provider-profile switch does from the history record onward,
   * shared between an automatic quota fallback (handleQuotaFailure) and a
   * user-initiated profiles.set: append the profileHistory/profileFallbackStore
   * record (skipped when `entry` is undefined — see below), move
   * profileChainIndex to `opts.index`, stop the old runner, attach a new one
   * under `entry`, then replay whatever turn was buffered or queued for this
   * session while the old runner was live.
   *
   * What stays with the caller: classifying the failure and choosing the next
   * chain entry via nextFallbackEntry (quota), vs. validating the requested
   * profile and installing a chain through applyProfileChain (manual); and
   * what a caller does with a `{ ok: false }` result (quota calls
   * failFallback; profiles.set turns it into an RpcError). A caller only
   * ever needs to *read* `quotaFailureInFlight` to decide whether to call
   * this at all — adding to it, bumping `runnerEpoch`, and (on every path
   * out) removing from it again are this method's own job, all the way
   * through the reattach and turn replay below.
   *
   * The guard's own add/delete live here too, wrapping the whole method in a
   * try/finally, rather than in a caller-side `finally` around an
   * `await this.switchProfile(...)`: `await`ing an already-resolved promise
   * still defers the continuation by one microtask, so a caller-side
   * `finally` would clear `quotaFailureInFlight` one tick later than this
   * method's own synchronous reattach-and-replay tail finishes. A second
   * quota failure arriving the instant the replacement runner reports
   * started — before that extra tick ran — would see the guard still set and
   * silently drop it. Clearing it here, as literally the last thing this
   * method's try block does before returning, keeps the same timing the
   * unified method had before this was two call sites.
   *
   * `entry` is undefined only for a manual switch to the unprofiled row:
   * there is no profile id to record as `activeProfileId`, so no
   * profileHistory/profileFallbackStore write happens for it — the session
   * simply has no chain and nothing to report, the same position every
   * session was in before profiles existed.
   */
  private async switchProfile(
    sessionId: string,
    provider: AgentProvider,
    entry: ProfileFallbackEntry | undefined,
    statusDetail: string,
    opts: {
      /** Position `entry` now occupies in the chain installed for this session. */
      index: number;
      primaryModel?: string;
      subagentModel?: string;
      /** Whether this switch was requested by a user (profiles.set) or the quota fallback path. */
      kind: 'quota' | 'manual';
    },
  ): Promise<{ ok: true; attachedSessionId: string } | { ok: false; reason: string }> {
    this.quotaFailureInFlight.add(sessionId);
    const releaseGuard = this.onceSwitchGuardRelease(sessionId);
    try {
      // Bumped here, before any await below, rather than waiting for
      // attach()'s own bump partway through this method. findSessionAnywhere
      // and oldRunner.stop() below both yield, and through that whole window
      // the superseded runner's closures would otherwise still pass
      // isLive(): a stray running->idle from its consume loop while stop()
      // drains (ClaudeSdkRunner fires both from the same loop) would delete
      // bufferedTurns before the replay further down gets to use it, and the
      // switch would complete silently with the user's turn gone.
      const epoch = ++this.nextRunnerEpoch;
      this.runnerEpoch.set(sessionId, epoch);
      if (entry !== undefined) {
        const history = this.profileHistoryEntries.get(sessionId) ?? [];
        history.push({
          profileId: entry.profile.id,
          statusDetail,
          at: new Date().toISOString(),
          ...(opts.kind === 'manual' ? { kind: 'manual' as const } : {}),
        });
        this.profileHistoryEntries.set(sessionId, history);
        this.profileChainIndex.set(sessionId, opts.index);
        // Persist the switch: activeProfileId and profileHistory must outlive
        // both the runner and this daemon process, since a session's transcript
        // is usually read after it has ended. The record is dropped only when
        // the session itself is removed (see publishRemoved) or when a new chain
        // is installed over it (see applyProfileChain). Only the profile id and
        // the prose statusDetail above are written — never a secret, since
        // profileChains/profileFallbackEntry.secret itself never reaches this
        // store.
        this.profileFallbackStore.set(sessionId, {
          activeProfileId: entry.profile.id,
          profileHistory: [...history],
        });
        await this.writeProfileFallbackStore();
      }

      return await this.replaceRunner(sessionId, provider, entry, {
        statusDetail,
        ...(opts.primaryModel !== undefined ? { primaryModel: opts.primaryModel } : {}),
        ...(opts.subagentModel !== undefined ? { subagentModel: opts.subagentModel } : {}),
        releaseGuard,
      });
    } finally {
      releaseGuard();
    }
  }

  /**
   * The process-control seam (see runner-process-control.ts): stop the
   * session's current runner and attach a replacement under the same session
   * id, keeping its permission mode and replaying the buffered and queued
   * turns. Callers own the `quotaFailureInFlight` claim and any history
   * record; `releaseGuard` is invoked as the last synchronous step of the
   * reattach-and-replay tail (see switchProfile's doc comment on why that
   * timing matters) and again on every early return.
   */
  private async replaceRunner(
    sessionId: string,
    provider: AgentProvider,
    entry: ProfileFallbackEntry | undefined,
    opts: ReplaceRunnerOptions,
  ): Promise<ReplaceRunnerResult> {
    const { statusDetail } = opts;
    try {
      const session = await this.findSessionAnywhere(sessionId);
      if (session === undefined || session.project.rootPath === UNKNOWN_PROJECT_ROOT) {
        return { ok: false, reason: `${statusDetail} (could not reattach: no known working directory)` };
      }
      const resumeCwd = resolveResumeCwd(session);
      if ('missing' in resumeCwd) {
        return { ok: false, reason: `${statusDetail} (${missingCwdMessage(sessionId, resumeCwd.missing)})` };
      }
      const cwd = resumeCwd.cwd;

      // Checked before the old runner is touched, so a refused Copilot launch
      // leaves the session on the runner it has.
      let copilotContext: CopilotLaunchContext | undefined;
      if (entry?.profile.transport === COPILOT_PROXY_TRANSPORT) {
        try {
          copilotContext = await this.prepareCopilotLaunch(provider, entry.profile);
        } catch (refusal) {
          return { ok: false, reason: `${statusDetail} (${describeError(refusal)})` };
        }
      }

      const state = this.runnerState.get(sessionId);
      const permissionMode = state?.permissionMode;
      // A session whose only turn ever attempted is the one that just
      // failed has never been written to a substrate under any profile;
      // the switch must launch the same way (`sessionId:`, not `resume:`) or
      // it resumes a session id the new provider has never heard of.
      const wasFresh = this.runnerFresh.get(sessionId) === true;
      // The exhausted runner's own consume loop does not end just because
      // this switch stopped tracking it: dispose it explicitly so its
      // process/query does not linger holding a stale event closure, and do
      // so before detaching bookkeeping so a synchronous 'exited' from stop()
      // finds nothing here to (mis)delete — attach()'s isLive() guard on the
      // new runner covers the rest regardless of ordering.
      const oldRunner = this.runners.get(sessionId);
      this.runners.delete(sessionId);
      this.runnerContext.delete(sessionId);
      this.runnerState.delete(sessionId);
      this.runnerStatusSince.delete(sessionId);
      this.runnerFresh.delete(sessionId);
      this.dropPendingPermissions(sessionId);
      if (oldRunner !== undefined) {
        // Bounded by QUOTA_SWITCH_STOP_TIMEOUT_MS (see its doc comment): a
        // wedged subprocess must not be allowed to hold up the switch
        // indefinitely. Safe to proceed regardless of which side of the race
        // wins, because the caller's epoch bump has already made this runner's
        // own event callbacks dead to this session.
        await stopRunnerWithDeadline(oldRunner, QUOTA_SWITCH_STOP_TIMEOUT_MS);
      }
      this.copilotTransport.release(sessionId);

      let resolvedNext: ResolvedProfile;
      try {
        const copilotCredential =
          copilotContext !== undefined ? await this.copilotTransport.issue(sessionId) : undefined;
        resolvedNext = resolveProfile({
          harness: provider,
          ...(copilotContext !== undefined && copilotCredential !== undefined
            ? {
                copilot: {
                  proxyUrl: copilotContext.proxyUrl,
                  catalog: copilotContext.catalog,
                  refused: this.copilotInference?.client.refusedModels() ?? [],
                  credential: copilotCredential,
                },
              }
            : {}),
          ...(entry !== undefined ? { profile: entry.profile } : {}),
          ...(entry?.secret !== undefined ? { secret: entry.secret } : {}),
          ...(entry?.env !== undefined ? { env: entry.env } : {}),
          ...(opts.primaryModel !== undefined ? { primaryModel: opts.primaryModel } : {}),
          ...(opts.subagentModel !== undefined ? { subagentModel: opts.subagentModel } : {}),
        });
      } catch (resolveError) {
        this.copilotTransport.release(sessionId);
        return { ok: false, reason: `${statusDetail} (reattach failed: ${describeError(resolveError)})` };
      }
      const start: RunnerStartOptions = {
        sessionId,
        cwd,
        profile: resolvedNext,
        ...(opts.primaryModel !== undefined ? { model: opts.primaryModel } : {}),
        ...(wasFresh ? { fresh: true } : {}),
      };
      if (permissionMode !== undefined) start.permissionMode = permissionMode;

      let attachedSessionId: string;
      try {
        attachedSessionId = await this.attach(sessionId, start, provider, entry?.profile.id);
      } catch (attachError) {
        return { ok: false, reason: `${statusDetail} (reattach failed: ${describeError(attachError)})` };
      }

      if (this.abandonedSwitches.delete(sessionId)) {
        // A sessions.interrupt arrived while this switch had no runner to
        // interrupt yet (see that handler) and asked to abandon it. The
        // replacement runner just attached with no way to have skipped that
        // start, so it stays attached and ready for the next real turn —
        // same as interrupting any other session — but the turn the user
        // asked to cancel is never replayed into it, nor is anything else
        // that queued behind it.
        this.pendingSendsDuringSwitch.delete(sessionId);
        this.bufferedTurns.delete(attachedSessionId);
        await this.runners.get(attachedSessionId)?.interrupt();
        return { ok: true, attachedSessionId };
      }

      // Replay the turn that was in flight when the old profile stopped being
      // usable, through the session id attach() actually returned: a provider
      // that names its own session id (Codex) moves bufferedTurns to that id as
      // part of the remap, so looking it up under the pre-remap `sessionId`
      // here would silently drop the turn.
      const buffered = this.bufferedTurns.get(attachedSessionId);
      if (buffered !== undefined) {
        this.runners.get(attachedSessionId)?.send(buffered.text, buffered.attachments);
      }
      // Anything sessions.send queued (under the pre-switch id — see the
      // RPC handler) while this switch was between removing the old runner
      // and this point goes out next, in arrival order, strictly after the
      // replay above so neither drops nor overtakes it.
      const queued = this.pendingSendsDuringSwitch.get(sessionId);
      if (queued !== undefined) {
        this.pendingSendsDuringSwitch.delete(sessionId);
        const newRunner = this.runners.get(attachedSessionId);
        let lastSent: { text: string; attachments?: readonly UserContentBlock[] } | undefined;
        for (const queuedEntry of queued) {
          traceRunnerSend('sessions.send(queued)', attachedSessionId, queuedEntry.clientMessageId);
          newRunner?.send(queuedEntry.text, queuedEntry.attachments);
          lastSent = queuedEntry;
        }
        if (lastSent !== undefined) this.bufferedTurns.set(attachedSessionId, lastSent);
      }
      return { ok: true, attachedSessionId };
    } finally {
      opts.releaseGuard();
    }
  }

  /**
   * A release function for one switch's claim that acts on its first call
   * only, so the replaceRunner tail and the caller's outer finally cannot
   * both release (the second would re-wake waiters and could clear a later
   * switch's claim).
   */
  private onceSwitchGuardRelease(sessionId: string): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.releaseSwitchGuard(sessionId);
    };
  }

  /** Clears the in-flight claim for `sessionId` and wakes anything waiting on it. */
  private releaseSwitchGuard(sessionId: string): void {
    this.quotaFailureInFlight.delete(sessionId);
    this.idleRelease.evaluate(sessionId);
    this.jobCompletionDelivery?.request();
    const waiters = this.quotaSwitchWaiters.get(sessionId);
    if (waiters !== undefined) {
      this.quotaSwitchWaiters.delete(sessionId);
      for (const resolve of waiters) resolve();
    }
  }

  /**
   * Stop the session's runner and reattach to the same session id under the
   * same provider profile, model and permission mode, with no profile
   * history record. Daemon side of sessions.restart: refuses unless the
   * runner is idle and no switch is in flight.
   */
  async restartRunner(sessionId: string): Promise<ReplaceRunnerResult> {
    const refuseUnlessRestartable = (): void => {
      const runner = this.runners.get(sessionId);
      if (runner === undefined) {
        throw new RpcError(RpcErrorCodes.NotAttached, `session ${sessionId} has no runner; resume first`);
      }
      // runner.status reads 'running' while a background task runs, so this
      // also refuses a restart that would kill a live task.
      if (this.quotaFailureInFlight.has(sessionId) || runner.status !== 'idle') {
        throw new RpcError(
          RpcErrorCodes.SessionNotIdle,
          `session ${sessionId} cannot restart while a turn, background task or runner switch is in flight`,
        );
      }
      if ((this.pendingPermissions.get(sessionId)?.size ?? 0) > 0) {
        throw new RpcError(
          RpcErrorCodes.SessionNotIdle,
          `session ${sessionId} cannot restart while permission requests are pending; answer them first`,
        );
      }
    };
    refuseUnlessRestartable();
    const session = await this.findSessionAnywhere(sessionId);
    if (session === undefined) {
      throw new RpcError(RpcErrorCodes.SessionNotFound, `session ${sessionId} not found`);
    }
    const cwd = session.project.rootPath;
    if (cwd === undefined || cwd === UNKNOWN_PROJECT_ROOT) {
      throw new RpcError(
        RpcErrorCodes.InternalError,
        `session ${sessionId} has no known working directory to restart in`,
      );
    }
    // The await above let the world change; re-check, then claim with no
    // await in between.
    refuseUnlessRestartable();
    this.quotaFailureInFlight.add(sessionId);
    const releaseGuard = this.onceSwitchGuardRelease(sessionId);
    try {
      const index = this.profileChainIndex.get(sessionId) ?? 0;
      const entry = this.profileChains.get(sessionId)?.[index] ?? this.soloProfiles.get(sessionId);
      const state = this.runnerState.get(sessionId);
      const primaryModel = state?.model ?? entry?.profile.primaryModel;
      const subagentModel = this.liveSubagentModel.get(sessionId) ?? entry?.profile.subagentModel;
      // Bumped before the first await inside replaceRunner so the superseded
      // runner's late callbacks are dead to this session, as in switchProfile.
      const epoch = ++this.nextRunnerEpoch;
      this.runnerEpoch.set(sessionId, epoch);
      const result = await this.replaceRunner(sessionId, session.provider ?? 'claude', entry, {
        statusDetail: 'Runner restarted by user request',
        ...(primaryModel !== undefined ? { primaryModel } : {}),
        ...(subagentModel !== undefined ? { subagentModel } : {}),
        releaseGuard,
      });
      if (!result.ok) {
        // The old runner is gone, so the session ends in the error state; any
        // turns queued during the restart window are reported, not lost.
        this.abandonedSwitches.delete(sessionId);
        const reason = result.reason + this.describeUndeliveredSends(sessionId);
        this.failFallback(sessionId, reason);
        return { ok: false, reason };
      }
      return result;
    } finally {
      releaseGuard();
    }
  }

  /**
   * Resolves once `sessionId`'s in-flight quota switch (if any) has finished,
   * success or failure. Used by `stopRunnersUnder` so worktree teardown never
   * acts on a session while it has no entry in `this.runners` to be found
   * under (see `quotaSwitchWaiters`'s own doc comment) — it waits the switch
   * out first, then the caller re-reads `this.runners`, which by then either
   * holds the replacement runner (switch succeeded) or nothing (switch
   * failed and the session ended in error, nothing left to stop).
   */
  private waitForQuotaSwitch(sessionId: string): Promise<void> {
    if (!this.quotaFailureInFlight.has(sessionId)) return Promise.resolve();
    return new Promise((resolve) => {
      const waiters = this.quotaSwitchWaiters.get(sessionId) ?? [];
      waiters.push(resolve);
      this.quotaSwitchWaiters.set(sessionId, waiters);
    });
  }

  /**
   * Called on every terminal path out of handleQuotaFailure before the
   * failure reason is handed to failFallback. sessions.send queues turns
   * under pendingSendsDuringSwitch while a switch is in flight (see the
   * queue branch in the RPC handler) and the caller of that RPC already
   * received {ok:true} for them. If the switch then fails outright — chain
   * exhausted, no known cwd, or reattach itself failing — nothing else ever
   * flushes that queue: left alone it would sit there silently until a
   * later switch wrongly replayed it (see applyProfileChain's own clear).
   * Draining it here and folding an unambiguous count into the statusDetail
   * is what makes the drop visible instead of silent; the RPC-level {ok:true}
   * stands, since the send genuinely was accepted at the time it arrived.
   */
  private describeUndeliveredSends(sessionId: string): string {
    const queued = this.pendingSendsDuringSwitch.get(sessionId);
    if (queued === undefined || queued.length === 0) return '';
    this.pendingSendsDuringSwitch.delete(sessionId);
    const plural = queued.length === 1 ? '' : 's';
    return ` (${queued.length} queued turn${plural} not delivered: switch failed before it could be sent)`;
  }

  /**
   * Terminal failure for a fallback attempt: the same detach bookkeeping and
   * broadcast the ordinary 'error' path performs, with `reason` as the
   * statusDetail instead of the substrate's own message. Used both when the
   * chain is exhausted and when a switch itself could not be carried out.
   */
  private failFallback(sessionId: string, reason: string): void {
    this.statusDetail.set(sessionId, reason);
    log('error', `runner error on session ${sessionId}: ${reason}`);
    this.runners.delete(sessionId);
    this.runnerContext.delete(sessionId);
    this.runnerEpoch.delete(sessionId);
    this.runnerState.delete(sessionId);
    this.runnerStatusSince.delete(sessionId);
    this.runnerFresh.delete(sessionId);
    this.dropPendingPermissions(sessionId);
    void this.broadcastSessionStatus(sessionId, 'error');
    this.sessions.invalidate();
  }

  /**
   * Forget a dead runner's undecided permission requests. Nobody can answer
   * them once the runner is gone, and an entry left behind outlives the
   * process that created it: the next resume of the same session would count
   * the phantom and tell the user to approve edits that no longer exist.
   * Clients hear about each dropped request so their dialogs close with it.
   */
  private dropPendingPermissions(sessionId: string): void {
    const pending = this.pendingPermissions.get(sessionId);
    if (pending === undefined) return;
    this.pendingPermissions.delete(sessionId);
    for (const requestId of pending.keys()) {
      for (const connection of this.connections) {
        this.notify(connection, 'permission.resolved', { sessionId, requestId });
      }
    }
  }

  private readonly deltaBuffers = new Map<string, { text: string; thinking: string }>();
  private deltaFlushTimer: ReturnType<typeof setTimeout> | undefined;

  /** Coalesce streaming deltas on a short timer so bursts don't flood the WS. */
  private bufferDelta(sessionId: string, channel: 'text' | 'thinking', textDelta: string): void {
    let buffer = this.deltaBuffers.get(sessionId);
    if (buffer === undefined) {
      buffer = { text: '', thinking: '' };
      this.deltaBuffers.set(sessionId, buffer);
    }
    buffer[channel] += textDelta;
    this.deltaFlushTimer ??= setTimeout(() => {
      this.deltaFlushTimer = undefined;
      for (const [id, pending] of this.deltaBuffers) {
        this.deltaBuffers.delete(id);
        for (const channelKey of ['text', 'thinking'] as const) {
          const chunk = pending[channelKey];
          if (chunk.length === 0) continue;
          for (const connection of this.connections) {
            if (!connection.subscriptions.has(id)) continue;
            this.notify(connection, 'chat.delta', {
              sessionId: id,
              itemId: `live:${id}`,
              channel: channelKey,
              textDelta: chunk,
              cursor: String(Date.now()),
            });
          }
        }
      }
    }, 40);
  }

  private async broadcastSessionStatus(sessionId: string, status: SessionStatus): Promise<void> {
    // knownSession, not findSession: a session created here has no
    // transcript until its first turn lands, and a status broadcast that
    // silently dropped it would leave the row frozen at its create-time text.
    // knownSession answers from the last published record when there is one,
    // which is the common case for a runner status flap (B25) — see its doc
    // comment for the freshness trade-off.
    const base = await this.knownSession(sessionId);
    if (base === undefined) return;
    // onStatus carries the raw turn transition. The asynchronous lookup gives
    // task events and a following turn time to run, so an attached runner's
    // current status is authoritative here as it is for snapshots. A terminal
    // runner has already detached, and therefore still uses the callback value.
    const runner = this.runners.get(sessionId);
    const currentStatus = runner === undefined ? status : mapRunnerStatus(runner.status);
    this.publish(this.decorate(base, currentStatus));
  }

  /** Expose runner-attachment so listSessions can mark attached sessions. */
  runnerStatusFor(sessionId: string): RunnerStatus | undefined {
    return this.runners.get(sessionId)?.status;
  }

  private reapFeeds(): void {
    for (const [sessionId, feed] of this.feeds) {
      if (feed.listenerCount === 0) {
        feed.dispose();
        this.feeds.delete(sessionId);
      }
    }
  }

  async close(): Promise<void> {
    await this.copilotTransport.dispose();
    await this.copilotUsage.flush().catch((error: unknown) => {
      log('error', `failed to flush Copilot usage: ${String(error)}`);
    });
    this.copilotInference?.dispose();
    const completionDelivery = this.jobCompletionDelivery;
    this.jobCompletionDelivery = undefined;
    completionDelivery?.dispose();
    // A quota switch already in flight (handleQuotaFailure) deletes the old
    // runner from `this.runners` before its replacement lands there, so the
    // stop loop below would silently skip it; and clearing
    // quotaFailureInFlight/profileChains/etc. out from under the switch's
    // still-running continuation would let it keep touching maps this method
    // is about to tear down, well after close() has returned. Let it finish
    // first, the same way stopRunnersUnder does for a single session.
    if (this.quotaFailureInFlight.size > 0) {
      await Promise.all([...this.quotaFailureInFlight].map((id) => this.waitForQuotaSwitch(id)));
    }
    const taskService = this.taskService;
    const managedJobs = this.managedJobs;
    const adoptedJobs = this.adoptedJobs;
    const receipts = this.jobDeliveryReceipts;
    const resources = this.jobResources;
    this.taskService = undefined;
    this.managedJobs = undefined;
    this.adoptedJobs = undefined;
    this.jobDeliveryReceipts = undefined;
    receipts?.dispose();
    await completionDelivery?.drain();
    if (this.terminalGrantTimer) clearInterval(this.terminalGrantTimer);
    this.terminalGrantTimer = undefined;
    if (this.retirementTimer) clearInterval(this.retirementTimer);
    this.retirementTimer = undefined;
    await this.retirementMaintenance;
    this.jobRetirement = undefined;
    this.jobResources = undefined;
    await resources?.dispose();
    this.idleRelease.dispose();
    if (this.deltaFlushTimer !== undefined) clearTimeout(this.deltaFlushTimer);
    if (this.jobUpdateFlushTimer !== undefined) clearTimeout(this.jobUpdateFlushTimer);
    this.jobUpdateFlushTimer = undefined;
    this.jobUpdateFlushScheduled = false;
    this.pendingJobUpdates.clear();
    this.pendingJobOutput.clear();
    if (this.waitingRefreshTimer !== undefined) {
      clearInterval(this.waitingRefreshTimer);
      this.waitingRefreshTimer = undefined;
    }
    if (this.taskRefreshTimer !== undefined) {
      clearInterval(this.taskRefreshTimer);
      this.taskRefreshTimer = undefined;
    }
    this.observer.dispose();
    // Forced daemon closure deliberately only stops local polling.  Each
    // supervisor owns its child and output descriptors, so it stays available
    // to the next daemon instance for recovery and explicit stop control.
    await managedJobs?.dispose();
    await adoptedJobs?.dispose();
    for (const runner of this.runners.values()) {
      await runner.stop().catch(() => undefined);
    }
    for (const sessionId of this.interruptSends.keys()) {
      this.rejectInterruptSend(sessionId, 'The daemon closed before the replacement message could be sent.');
    }
    this.runners.clear();
    this.runnerContext.clear();
    this.runnerState.clear();
    this.sessionCost.clear();
    this.copilotRunSessions.clear();
    this.statusDetail.clear();
    this.resumeRefusals.clear();
    this.runnerStatusSince.clear();
    this.profileChains.clear();
    this.soloProfiles.clear();
    this.profileChainIndex.clear();
    this.profileHistoryEntries.clear();
    this.bufferedTurns.clear();
    this.runnerFresh.clear();
    this.freshCodexThreads.clear();
    this.runnerNotices.clear();
    this.runnerEpoch.clear();
    this.liveSubagentModel.clear();
    this.pendingSendsDuringSwitch.clear();
    this.quotaFailureInFlight.clear();
    this.abandonedSwitches.clear();
    this.pendingPermissions.clear();
    this.lastPublished.clear();
    this.sessions.diffStats.dispose();
    this.clearTitlePushTimers();
    for (const feed of this.feeds.values()) feed.dispose();
    this.feeds.clear();
    this.sessions.codexCatalog?.close();
    await taskService?.close();
    this.codexPool.close();
    for (const connection of this.connections) connection.socket.close();
    this.wss?.close();
    await new Promise<void>((resolve) => {
      if (this.http === undefined) return resolve();
      this.http.close(() => resolve());
    });
    // Runner shutdown and completed RPCs can enqueue final persistence updates.
    // Do not leave writes recreating state files after close() has returned.
    await this.profileFallbackWrites;
    await this.modelListWrites;
  }
}

/**
 * Mark a session being created in a worktree that already existed, so it
 * groups under the repo the worktree belongs to rather than standing up a
 * project of its own at the worktree's path.
 *
 * It reads the same lookup the cold derivation does, which is what keeps the
 * record consistent across the moment the transcript appears: a new session
 * has no transcript yet, so the row a client sees now is built here and the
 * row it sees on the next list refresh is built from disk, and the two have to
 * agree about which project the session belongs to.
 *
 * The branch is left to that refresh. Reading it means a git call, and the
 * transcript carries it as soon as the session has written anything.
 */
function applyExistingWorktree(session: Session, cwd: string): void {
  const existing = locateWorktree(cwd);
  if (existing === undefined) return;
  session.worktreePath = existing.worktreePath;
  session.repoRootPath = existing.repoRootPath;
}

function validTaskRef(value: unknown): value is { rootSessionId: string; taskKey: string } {
  return !!value && typeof value === 'object'
    && typeof (value as { rootSessionId?: unknown }).rootSessionId === 'string'
    && (value as { rootSessionId: string }).rootSessionId.length > 0
    && typeof (value as { taskKey?: unknown }).taskKey === 'string'
    && (value as { taskKey: string }).taskKey.length > 0;
}

/** Codex emits threadId for most lifecycle notifications and thread.id on started. */
function codexNotificationThreadId(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const params = value as { threadId?: unknown; thread?: { id?: unknown } };
  if (typeof params.threadId === 'string' && params.threadId.length > 0) return params.threadId;
  return typeof params.thread?.id === 'string' && params.thread.id.length > 0 ? params.thread.id : undefined;
}

/** thread/name/updated carries its title as threadName, not the generic name field. */
function codexNotificationThreadName(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const threadName = (value as { threadName?: unknown }).threadName;
  return typeof threadName === 'string' && threadName.trim().length > 0 ? threadName.trim() : undefined;
}

/** Record kinds the SDK's fork slices over; sidechain records are excluded. */
const FORK_RECORD_KINDS = new Set(['user', 'assistant', 'attachment', 'system', 'progress']);

interface ForkPoint {
  /** Whether atUuid names a fork-eligible record in the transcript. */
  found: boolean;
  /** Effective slice end, inclusive; undefined copies the whole transcript. */
  upToMessageId?: string;
}

/** A full transcript record with the fields the fork-point resolution reads. */
type ForkRecord = RawEnvelope & { message?: RawMessage };

/**
 * Ids of a record's tool_use blocks, or the tool_use ids its tool_result
 * blocks answer, depending on blockType.
 */
function toolBlockIds(record: ForkRecord, blockType: 'tool_use' | 'tool_result'): string[] {
  const content = record.message?.content;
  if (!Array.isArray(content)) return [];
  const ids: string[] = [];
  for (const block of content) {
    if (block.type !== blockType) continue;
    const id = blockType === 'tool_use' ? block.id : block.tool_use_id;
    if (typeof id === 'string') ids.push(id);
  }
  return ids;
}

/**
 * Locates atUuid in the transcript and resolves the slice end a fork at that
 * message should use. Eligibility mirrors the SDK's fork filter: record kinds
 * user/assistant/attachment/system/progress with isSidechain !== true.
 *
 * Pairing rule: an assistant record whose message content carries tool_use
 * blocks is answered by later user records carrying tool_result blocks with
 * matching tool_use_id. Slicing between the two would leave a dangling
 * tool_use, so the slice end advances to the record whose tool_results clear
 * the last outstanding tool_use — and keeps advancing if that record itself
 * issues new tool_use blocks. When the transcript ends with tool_use still
 * outstanding, the slice end is left undefined (whole-transcript copy).
 */
async function resolveForkPoint(transcriptPath: string, atUuid: string): Promise<ForkPoint> {
  /** Outstanding tool_use ids past the fork point; undefined until atUuid is seen. */
  let pending: Set<string> | undefined;
  try {
    for await (const parsed of streamParsedLines(transcriptPath)) {
      if (!('line' in parsed) || !FORK_RECORD_KINDS.has(parsed.kind)) continue;
      const record = parsed.line as ForkRecord;
      if (typeof record.uuid !== 'string' || record.isSidechain === true) continue;
      if (pending === undefined) {
        if (record.uuid !== atUuid) continue;
        pending = new Set(toolBlockIds(record, 'tool_use'));
        if (pending.size === 0) return { found: true, upToMessageId: atUuid };
        continue;
      }
      for (const id of toolBlockIds(record, 'tool_result')) pending.delete(id);
      if (pending.size === 0) {
        for (const id of toolBlockIds(record, 'tool_use')) pending.add(id);
        if (pending.size === 0) return { found: true, upToMessageId: record.uuid };
      }
    }
  } catch {
    // Missing or unreadable transcript: treat the fork point as absent.
    return { found: false };
  }
  // atUuid was found but its tool_use chain runs to the end of the file.
  if (pending !== undefined) return { found: true };
  return { found: false };
}

/**
 * Plain wording for a background agent with no job state file behind it, so a
 * message never shows a reader an internal status word like 'needs-input'.
 * Anything not listed leaves the state clause off rather than inventing one.
 */
const BACKGROUND_AGENT_ACTIVITY: Partial<Record<SessionStatus, string>> = {
  running: 'working',
  'needs-input': 'waiting for input',
  idle: 'idle',
};

/** How a user gets out from under a background agent holding their session. */
const BACKGROUND_AGENT_REMEDY =
  'Attach to it with `claude agents`, or stop the job, then resume here; ' +
  'forking the session branches off a copy you can drive now.';

/**
 * Why a resume was turned down for a session a background agent is driving.
 * Names the job, because `claude agents` lists jobs by that id and finding the
 * right one is the first thing the reader has to do.
 */
function backgroundAgentBusyReason(sessionId: string, external: ExternalSessionState): string {
  const job = external.jobId === undefined ? '' : ` (job ${external.jobId})`;
  // The job's own word for what it is doing where there is one; a bg agent
  // started outside the jobs machinery has no job file, so its live process
  // record answers instead, rendered in words a reader recognises.
  const activity = external.jobState ?? BACKGROUND_AGENT_ACTIVITY[external.status];
  const state = activity === undefined ? '' : `, ${activity}`;
  const blockedOn =
    external.needs === undefined || external.needs.trim() === ''
      ? ''
      : ` It is waiting on: ${external.needs.trim()}.`;
  return (
    `Session ${sessionId} is running as a Claude Code background agent${job}${state}, ` +
    `so the CLI will not resume it here.${blockedOn} ${BACKGROUND_AGENT_REMEDY}`
  );
}

function mapRunnerStatus(status: RunnerStatus): SessionStatus {
  switch (status) {
    case 'starting':
    case 'running':
      return 'running';
    case 'needs-input':
      return 'needs-input';
    case 'idle':
      return 'idle';
    case 'error':
      return 'error';
    case 'exited':
      return 'done';
  }
}

/** True when the window's first line parses as a turn start. */
function windowStartsAtTurnStart(window: TailWindow): boolean {
  const first = window.lines[0];
  if (first === undefined) return false;
  const parsed = parseLine(first);
  return parsed !== null && isTurnStart(parsed);
}

/** Compare opaque output cursors without treating their byte distance as an ordering. */
function compareJobCursors(jobId: string, left: string, right: string): number {
  const parse = (value: string) => {
    if (!value.startsWith('joc1.')) throw new Error();
    const decoded: unknown = JSON.parse(Buffer.from(value.slice(5), 'base64url').toString('utf8'));
    if (!decoded || typeof decoded !== 'object') throw new Error();
    const cursor = decoded as { j?: unknown; g?: unknown; o?: unknown };
    const offset = cursor.o;
    if (cursor.j !== jobId || typeof cursor.g !== 'string' || !cursor.g || typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) throw new Error();
    return { g: cursor.g, o: offset };
  };
  const a = parse(left); const b = parse(right);
  if (a.g !== b.g) throw new Error();
  return Math.sign(a.o - b.o);
}

export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

function soloProfileEntry(
  profile: ProviderProfile,
  secret: string | undefined,
  env: Record<string, string> | undefined,
): ProfileFallbackEntry {
  return {
    profile,
    ...(secret !== undefined ? { secret } : {}),
    ...(env !== undefined ? { env } : {}),
  };
}
