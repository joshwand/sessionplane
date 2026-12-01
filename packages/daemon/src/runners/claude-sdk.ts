// ClaudeSdkRunner: hosts one long-lived Agent SDK query() per attached session.
// Streaming input keeps the session alive across turns; the SDK persists to the
// same ~/.claude transcript the rest of the system reads.

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';

import {
  query,
  type Options,
  type PermissionResult,
  type Query,
  type SDKAssistantMessage,
  type SDKResultMessage,
  type SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';

import { isPermissionMode, type TaskSummary } from '@sessionplane/protocol';

import { describeError, log } from '../log.js';

import { TaskTracker, isTaskEvent, type TaskEvent } from './tasks.js';

import type { UserContentBlock } from '../attachments.js';
import { launchEnv } from '../provider-profile.js';

import type {
  ModelChoice,
  PermissionDecision,
  Runner,
  RunnerContextUsage,
  RunnerEvents,
  RunnerStartOptions,
  RunnerStatus,
  RunnerStatusError,
} from './runner.js';

const PERMISSION_TIMEOUT_MS = 10 * 60 * 1000;

// Declares to the SDK that this runner renders a per-task stop control --
// stopTask() below, wrapping Query.stopTask -- so Query.interrupt() spares
// running background tasks/subagents and only aborts the current turn.
// Without this declaration the SDK fails closed: an interrupt kills every
// background task, because a spared runaway task would otherwise be
// unstoppable short of ending the whole session.
const PER_TASK_STOP_AFFORDANCE = true;

// How long stop() waits for running tasks' stopTask control requests to
// confirm before proceeding anyway. Query.stopTask carries no timeout or
// AbortSignal of its own, so a wedged or already-exited CLI would otherwise
// hang stop() forever and, with it, the input.close()/interrupt() that must
// follow. A couple of seconds is well past a healthy control-request round
// trip and short enough that stop()'s unbounded callers (worktree removal,
// daemon close) do not stall noticeably waiting on a dead process.
const STOP_TASKS_TIMEOUT_MS = 2000;

/**
 * The run's spend so far, in US dollars, as a result message reports it.
 *
 * total_cost_usd is the SDK's own dollar figure for the query() call and the
 * field to use: it covers the same calls modelUsage does, subagents and
 * sidechains included, and it arrives already priced. Deriving dollars from
 * token counts here would mean carrying a rate table that goes quietly wrong
 * the next time prices move. Summed modelUsage is the fallback for a result
 * that carries per-model dollars but no total.
 *
 * Returns undefined for a result that reports nothing: the SDK documents
 * crash and startup-error results as carrying zeroed values, and a zero there
 * is an absence of information rather than a free turn. Cumulative for the
 * run, so callers replace rather than add.
 */
export function costUsdOfResult(result: SDKResultMessage): number | undefined {
  const reported = result.total_cost_usd;
  if (typeof reported === 'number' && Number.isFinite(reported) && reported > 0) {
    return reported;
  }
  let summed = 0;
  for (const entry of Object.values(result.modelUsage ?? {})) {
    const perModel = entry?.costUSD;
    if (typeof perModel === 'number' && Number.isFinite(perModel) && perModel > 0) {
      summed += perModel;
    }
  }
  return summed > 0 ? summed : undefined;
}

/**
 * Structured detail for a failed result, from fields the SDK documents on the
 * result message itself. `api_error_status` carries the HTTP status but only
 * exists on the 'success' subtype's type — a failed API call still comes back
 * as subtype 'success' with `is_error: true` and the status on that same
 * field; only a harness-level failure (max turns, max budget, ...) uses one
 * of the other subtypes, which carry no HTTP status of their own.
 * `assistantError` is the substrate's own error code, read off whichever
 * assistant message most recently reported one — the result message carries
 * no code of its own. Returns undefined for a result that reports no
 * failure.
 */
export function structuredErrorOfResult(
  result: SDKResultMessage,
  assistantError?: string,
): RunnerStatusError | undefined {
  const failed = result.subtype !== 'success' || result.is_error;
  if (!failed) return undefined;
  const error: RunnerStatusError = { errorType: result.subtype };
  if (result.subtype === 'success' && typeof result.api_error_status === 'number') {
    error.httpStatus = result.api_error_status;
  }
  if (assistantError !== undefined) error.errorCode = assistantError;
  return error;
}

/** Text from an SDK assistant error, excluding ordinary assistant prose. */
function errorTextOfAssistant(message: SDKAssistantMessage): string | undefined {
  if (message.error === undefined) return undefined;
  const text = message.message.content
    .flatMap((block) => (block.type === 'text' ? [block.text.trim()] : []))
    .filter((part) => part.length > 0)
    .join(' ');
  return text.length > 0 ? text : undefined;
}

/** Human-readable detail for a failed result, for the status event's `detail` string. */
function detailOfResult(
  result: SDKResultMessage,
  assistantError?: string,
  assistantErrorText?: string,
): string | undefined {
  const failed = result.subtype !== 'success' || result.is_error;
  if (!failed) return undefined;

  const reported =
    result.subtype === 'success'
      ? result.result.trim()
      : result.errors.map((error) => error.trim()).filter((error) => error.length > 0).join('; ');
  const diagnostics: string[] = [];
  if (result.subtype === 'success' && typeof result.api_error_status === 'number') {
    diagnostics.push(`HTTP ${result.api_error_status}`);
  }
  if (assistantError !== undefined) diagnostics.push(`error ${assistantError}`);
  if (result.subtype !== 'success') diagnostics.push(result.subtype);

  const fallback = diagnostics.join('; ');
  if (reported.length > 0) {
    return fallback.length > 0 ? `${reported} (${fallback})` : reported;
  }
  if (assistantErrorText !== undefined) {
    return fallback.length > 0 ? `${assistantErrorText} (${fallback})` : assistantErrorText;
  }
  return fallback.length > 0 ? `Claude SDK error: ${fallback}` : 'Claude SDK reported an error.';
}

/**
 * The SDK's own native CLI binary is resolved relative to the SDK module path,
 * which breaks inside a single-file bundle. Fall back to the user's installed
 * `claude` — required for a populated ~/.claude anyway, and it keeps the CLI
 * version identical to what the user runs in their terminal.
 */
let resolvedClaudePath: string | null | undefined;
/** The absolute path `claude` would launch from, or undefined when it is not installed. */
export function findClaudeExecutable(): string | undefined {
  if (resolvedClaudePath !== undefined) return resolvedClaudePath ?? undefined;
  const override = process.env['SESSIONPLANE_CLAUDE_EXECUTABLE'];
  if (override !== undefined && existsSync(override)) {
    resolvedClaudePath = override;
    return override;
  }
  try {
    const found = execFileSync('/bin/sh', ['-lc', 'command -v claude'], {
      encoding: 'utf8',
      timeout: 10_000,
    }).trim();
    resolvedClaudePath = found.length > 0 ? found : null;
  } catch {
    resolvedClaudePath = null;
  }
  return resolvedClaudePath ?? undefined;
}

class AsyncQueue<T> implements AsyncIterable<T> {
  private readonly values: T[] = [];
  private waiter: ((value: IteratorResult<T>) => void) | undefined;
  private closed = false;

  push(value: T): void {
    if (this.closed) return;
    if (this.waiter !== undefined) {
      const resolve = this.waiter;
      this.waiter = undefined;
      resolve({ value, done: false });
    } else {
      this.values.push(value);
    }
  }

  close(): void {
    this.closed = true;
    if (this.waiter !== undefined) {
      const resolve = this.waiter;
      this.waiter = undefined;
      resolve({ value: undefined as never, done: true });
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: (): Promise<IteratorResult<T>> => {
        const value = this.values.shift();
        if (value !== undefined) return Promise.resolve({ value, done: false });
        if (this.closed) return Promise.resolve({ value: undefined as never, done: true });
        return new Promise((resolve) => {
          this.waiter = resolve;
        });
      },
    };
  }
}

/**
 * Read Claude's model catalog without running a turn, for a fresh install
 * with nothing in model-list-cache.json yet (TASK-97 AC #3). Starts an SDK
 * `query()` whose prompt is an async iterable that never yields a message —
 * the same streaming-input shape ClaudeSdkRunner.start() uses, just with
 * nothing ever pushed onto it — then reads `supportedModels()`, which
 * resolves from the CLI's `initialize` handshake response (its
 * `availableModels`, narrowed to the given folder) rather than from any
 * model turn or Anthropic API call: the SDK's own docs for the `prewarm()`
 * spare-process pool describe `supportedModels()` on a claimed spare as
 * "wait[ing] for the claim's answer and then describ[ing] the claimed
 * session... as they would after a cold `query()`", i.e. answered by the
 * handshake a session start always performs, not by a turn. No prompt is
 * ever sent here, so no turn can run and no message/completion API call is
 * made. The generator is drained in the background purely to keep the SDK's
 * read loop pumping the process's stdout while the control request is in
 * flight; it is never iterated by a caller and discards everything it sees.
 * `cwd` should be a directory outside any project (see model-list-fetch.ts),
 * matching prewarm()'s own "private parking directory, never the session's
 * own" pattern.
 *
 * Only `settingSources: ['user']` is loaded — never 'project'/'local' — so
 * this can only ever read `~/.claude/settings.json`. sdk.d.ts documents
 * `settingSources` as gating which settings.json files are read at all
 * ("When omitted, all sources are loaded... Pass [] to disable filesystem
 * settings"), so a source left out is never consulted, hooks included; a
 * project's own SessionStart hook (e.g. one committed under a repo that
 * happens to be `cwd`) can therefore never fire here. 'user' stays in
 * because sdk.d.ts also says a claimed spare's `supportedModels()` narrows
 * by "the folder's `availableModels`", which can be user-level policy, so
 * dropping 'user' too could silently under-report the catalog. This does
 * not suppress a hook the user has configured at the user level (sdk.d.ts:
 * "SessionStart and Setup hook events are always emitted" and there is no
 * Options flag to disable hook execution itself, only which settings files
 * are read) — an accepted, narrow exposure to the user's own global config,
 * not a project's. `persistSession: false` (sdk.d.ts: "Sessions will not be
 * saved to ~/.claude/projects/ and cannot be resumed later") stops this
 * fetch from ever writing a transcript file, so it can never appear as a
 * session SessionPlane would list.
 *
 * `timeoutMs` bounds the whole fetch, including cleanup: on expiry the
 * passed-in `AbortController` is aborted first (Options.abortController:
 * "When aborted, the query will stop and clean up resources", i.e. the CLI
 * child process itself is torn down) so the process cannot outlive this
 * call even though `supportedModels()` never settles on its own, and the
 * same input-close/interrupt/drain cleanup below still runs afterwards.
 */
export async function fetchClaudeModelList(cwd: string, timeoutMs: number): Promise<ModelChoice[]> {
  const input = new AsyncQueue<SDKUserMessage>();
  const abortController = new AbortController();
  const sdkOptions: Options = {
    cwd,
    settingSources: ['user'],
    persistSession: false,
    abortController,
  };
  const claudePath = findClaudeExecutable();
  if (claudePath !== undefined) sdkOptions.pathToClaudeCodeExecutable = claudePath;
  const handle = query({ prompt: input, options: sdkOptions });
  const drain = (async () => {
    try {
      for await (const _message of handle) {
        // Discarded: this fetch never sends a prompt, so no turn message
        // should ever arrive here, but the SDK's stdout reader still needs
        // to be pumped for supportedModels()'s control response to resolve.
      }
    } catch {
      // The process exited or was interrupted below; nothing to act on.
    }
  })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const models = await new Promise<Awaited<ReturnType<typeof handle.supportedModels>>>((resolve, reject) => {
      timer = setTimeout(() => {
        // Aborting settles this promise by rejecting it below (the
        // supportedModels() call this races never resolves an aborted
        // process's request), which is what lets the finally block run and
        // tear the process down for certain instead of leaving it parked.
        abortController.abort();
        reject(new Error(`claude model list fetch timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      handle.supportedModels().then(resolve, reject);
    });
    return models.map((info) => {
      const choice: ModelChoice = { value: info.value, displayName: info.displayName };
      if (info.description.length > 0) choice.description = info.description;
      return choice;
    });
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    input.close();
    try {
      await handle.interrupt();
    } catch {
      // Already ended (aborted, process exited, or nothing to interrupt); fine either way.
    }
    await drain.catch(() => undefined);
  }
}

interface PendingPermission {
  resolve: (result: PermissionResult) => void;
  timer: ReturnType<typeof setTimeout>;
  input: Record<string, unknown>;
  signal: AbortSignal;
  onAbort: () => void;
}

export class ClaudeSdkRunner implements Runner {
  readonly kind = 'claude-sdk';
  private statusValue: RunnerStatus = 'starting';
  /** True while the current 'error' status came from a failed turn on a live loop. */
  private errorRecoverable = false;
  private readonly input = new AsyncQueue<SDKUserMessage>();
  private queryHandle: Query | undefined;
  private readonly pendingPermissions = new Map<string, PendingPermission>();
  private consumeLoop: Promise<void> | undefined;
  private currentModel: string | undefined;
  private currentPermissionMode: string | undefined;
  private modelListCache: ModelChoice[] | undefined;
  private readonly taskTracker = new TaskTracker();
  /**
   * The most recent error code an assistant message carried this turn. The
   * result message that ends the turn reports no code of its own, so this is
   * carried forward to attach to the status event a failed result produces.
   * Reset per turn in send() so a stale code from a prior failed turn cannot
   * leak onto a later, unrelated one.
   */
  private lastAssistantError: string | undefined;
  /** The error-bearing assistant message's text, never ordinary assistant prose. */
  private lastAssistantErrorText: string | undefined;
  /**
   * Set in interrupt() when a permission request was still pending at the
   * time -- the case where denying it with `interrupt: true` gives the CLI
   * an abort reason of 'permission-stop', which it then reports as a
   * subtype 'error_during_execution' result rather than a plain abort. That
   * result arrives asynchronously, after interrupt() has already set the
   * runner idle, so without this flag it would read as a fresh failure and
   * override 'idle' back to 'error'.
   *
   * Cleared on the next `result` message the consume loop sees, whatever its
   * subtype -- that is the result closing out the interrupted turn, since a
   * turn cannot end without a `result` message closing it out. Deliberately
   * NOT cleared by send(): decision 6.3.A lets a replacement turn be queued
   * and even start before this stale result arrives (interrupt-and-send's
   * `sendsAfterInterruptAck` path sends right after `interrupt()` resolves,
   * without waiting for idle), and clearing on send() would let that
   * in-flight stale result land during the replacement turn and be misread
   * as a fresh failure on it. Bounded to exactly one result either way, so a
   * genuine second failure -- on the replacement turn or otherwise -- is
   * never swallowed. Also cleared when the consume loop ends (exit or
   * throw), so it cannot outlive a crashed CLI with no result left to
   * consume it.
   *
   * When it suppresses a result, that result's status is left alone rather
   * than forced to 'idle': interrupt() already set status appropriately --
   * 'idle' for a plain interrupt, or unchanged (still 'running') if a
   * replacement turn is already under way on the sendsAfterInterruptAck
   * path. Forcing 'idle' here would, in the replacement-turn case, fire a
   * bogus running -> idle transition mid-turn and then dedup away the
   * replacement's real completion once it actually arrives.
   */
  private interruptedWithPendingPermission = false;

  constructor(private readonly events: RunnerEvents) {}

  get status(): RunnerStatus {
    // An async subagent can still be running after the SDK's result message
    // marked the runner idle; that leaves a task row pulsing 'running' under
    // a session that reads 'idle'. Elevate only out of 'idle' — never out of
    // 'error' or 'exited', where the driving process is already gone and a
    // live sidecar task must not make the runner look alive again.
    if (this.statusValue === 'idle' && this.taskTracker.hasRunningTasks()) return 'running';
    return this.statusValue;
  }

  /**
   * The raw turn state, unlike `status` above: never elevated by a running
   * background task, so a caller deciding whether there is a turn to
   * interrupt (as opposed to whether the session merely looks busy) reads
   * this instead. `needs-input` counts as active — a turn mid-permission
   * prompt still has a live turn behind it.
   */
  get turnActive(): boolean {
    return this.statusValue === 'running' || this.statusValue === 'needs-input';
  }

  /**
   * The SDK's own input queue accepts a send right after `interrupt()`
   * resolves and orders it against whatever a background task notification
   * starts next (decision 6.3.A) — no need to wait for an idle event that
   * back-to-back turns may never produce (TASK-93).
   */
  readonly sendsAfterInterruptAck = true;

  private setStatus(
    status: RunnerStatus,
    detail?: string,
    error?: RunnerStatusError,
    recoverable?: boolean,
  ): void {
    // A root turn can report running/idle while a nested tool request remains
    // parked. Keep the runner visibly actionable until every request settles;
    // transport failures and exit remain authoritative.
    if (
      this.pendingPermissions.size > 0 &&
      (status === 'running' || status === 'idle')
    ) {
      status = 'needs-input';
    }
    // A fatal error must still reach the owner when the status is already a
    // recoverable 'error', or the dead runner would stay attached.
    const escalatesError =
      status === 'error' && this.statusValue === 'error' && this.errorRecoverable && recoverable !== true;
    if (this.statusValue === status && !escalatesError) return;
    this.statusValue = status;
    this.errorRecoverable = status === 'error' && recoverable === true;
    this.events.onStatus(status, detail, error, recoverable);
  }

  async start(options: RunnerStartOptions): Promise<void> {
    const sdkOptions: Options = {
      ...(options.fresh === true
        ? { sessionId: options.sessionId }
        : { resume: options.sessionId }),
      cwd: options.cwd,
      includePartialMessages: true,
      // The SDK requires this launch capability before a running session can
      // switch to bypassPermissions. The selected initial mode remains
      // independent below, so normal starts keep their requested mode.
      allowDangerouslySkipPermissions: true,
      perTaskStopAffordance: PER_TASK_STOP_AFFORDANCE,
      canUseTool: (toolName, input, { signal, agentID, toolUseID }) =>
        this.onCanUseTool(toolName, input, signal, agentID, toolUseID),
      // Load the same setting sources the interactive CLI would, so hooks,
      // skills, and permissions behave identically.
      settingSources: ['user', 'project', 'local'],
    };
    if (options.model !== undefined) sdkOptions.model = options.model;
    // A cold session's mode comes off a transcript that may have been written
    // by another Claude Code version, so a name this build does not know can
    // reach here. Such a mode is left off the start options rather than handed
    // to the SDK, and the session's real mode arrives with the init message.
    if (options.permissionMode !== undefined) {
      if (isPermissionMode(options.permissionMode)) {
        sdkOptions.permissionMode = options.permissionMode;
        this.notePermissionMode(options.permissionMode);
      } else {
        console.error(
          `[runner] ignoring unsupported permission mode '${options.permissionMode}' at start`,
        );
      }
    }
    if (options.model !== undefined) this.noteModel(options.model);
    // A profile's endpoint and credential reach the claude binary through the
    // child environment. Options.env REPLACES that environment rather than
    // merging, so launchEnv spreads the daemon's own on top of the overlay —
    // and returns undefined for an empty overlay, which keeps an unprofiled
    // session off this option entirely and on SDK-managed inheritance.
    if (options.profile !== undefined) {
      const env = launchEnv(options.profile);
      if (env !== undefined) sdkOptions.env = env;
    }
    const claudePath = findClaudeExecutable();
    if (claudePath !== undefined) sdkOptions.pathToClaudeCodeExecutable = claudePath;

    this.queryHandle = query({ prompt: this.input, options: sdkOptions });
    this.consumeLoop = this.consume(this.queryHandle);
    this.setStatus('idle');
  }

  private async consume(handle: Query): Promise<void> {
    const debug = process.env['SESSIONPLANE_DEBUG_RUNNER'] === '1';
    try {
      for await (const message of handle) {
        if (debug) {
          const eventType =
            message.type === 'stream_event'
              ? `:${(message.event as { type?: string }).type}`
              : '';
          const detail =
            message.type === 'system' ? ` ${JSON.stringify(message).slice(0, 300)}` : '';
          console.error(`[runner] ${message.type}${eventType}${detail}`);
        }
        switch (message.type) {
          case 'stream_event': {
            const event = message.event as {
              type?: string;
              delta?: { type?: string; text?: string; thinking?: string };
            };
            if (event.type === 'content_block_delta') {
              if (event.delta?.type === 'text_delta' && typeof event.delta.text === 'string') {
                this.events.onDelta('text', event.delta.text);
              } else if (
                event.delta?.type === 'thinking_delta' &&
                typeof event.delta.thinking === 'string'
              ) {
                this.events.onDelta('thinking', event.delta.thinking);
              }
            } else if (event.type === 'message_start') {
              this.setStatus('running');
            }
            break;
          }
          case 'assistant':
            // Persisted to the transcript; SessionFeed delivers them. The
            // error code, if any, is not: the result message that ends the
            // turn carries no code of its own, so it is captured here for
            // structuredErrorOfResult to attach to that result's status event.
            if (message.error !== undefined) {
              this.lastAssistantError = message.error;
              this.lastAssistantErrorText = errorTextOfAssistant(message);
            }
            break;
          case 'user':
            // Persisted to the transcript; SessionFeed delivers them.
            break;
          case 'result': {
            // The first result after interrupt() denied a pending permission
            // is the one closing out the interrupted turn -- possibly the
            // CLI's 'permission-stop'-abort report, subtype
            // 'error_during_execution', rather than a plain abort (see the
            // flag's own comment). Consumed here regardless of this result's
            // subtype, since only that first result can be the interrupted
            // turn's; a later result (a replacement turn's own, say) is
            // never mistaken for it even if send() queued that turn before
            // this stale one arrived.
            const closesInterruptedTurn = this.interruptedWithPendingPermission;
            this.interruptedWithPendingPermission = false;
            const suppressAsInterrupt =
              closesInterruptedTurn && message.subtype === 'error_during_execution';
            const structuredError = suppressAsInterrupt
              ? undefined
              : structuredErrorOfResult(message, this.lastAssistantError);
            this.noteCost(message);
            // A result closes the parent turn, not every task it delegated.
            // The SDK marks background registration explicitly; those rows
            // (and older events with no registration fact) remain live until
            // a terminal task event or CLI shutdown. A false registration is
            // evidence that the blocking foreground tool call ended here.
            if (this.taskTracker.settleForegroundRunning()) {
              this.events.onTasksChanged?.(this.taskTracker.list());
            }
            // Fire-and-forget: a stale meter is better than blocking the loop.
            void this.refreshContextUsage(message);
            if (structuredError !== undefined) {
              this.setStatus(
                'error',
                detailOfResult(message, this.lastAssistantError, this.lastAssistantErrorText),
                structuredError,
                // The CLI process and this consume loop keep running after an
                // error result and may ask for permission or take another turn.
                true,
              );
            } else if (!suppressAsInterrupt) {
              this.setStatus('idle');
            }
            // suppressAsInterrupt: this result belongs to the turn
            // interrupt() already ended, and interrupt() already set status
            // itself -- 'idle' for a plain interrupt, or left at 'running'
            // if interrupt-and-send's sendsAfterInterruptAck path already
            // started a replacement turn. Calling setStatus('idle') here
            // regardless would, in that replacement case, fire a bogus
            // running -> idle transition mid-turn (server.ts's onStatus
            // reacts to it: clears bufferedTurns, releases any interruptSend,
            // requests job completion delivery) and then dedup silently
            // against the replacement's real completion once it arrives.
            break;
          }
          case 'system':
            if (message.subtype === 'init') {
              this.setStatus('idle');
              this.noteModel(message.model);
              this.notePermissionMode(message.permissionMode);
            } else if (message.subtype === 'status' && message.permissionMode !== undefined) {
              this.notePermissionMode(message.permissionMode);
            } else if (isTaskEvent(message)) {
              // Delegated work: subagents and substrate-tracked tool runs.
              // The tracker owns the whole list, so a change republishes it.
              if (this.taskTracker.apply(message as unknown as TaskEvent)) {
                this.events.onTasksChanged?.(this.taskTracker.list());
              }
            }
            break;
          default:
            break;
        }
      }
      // A crashed or ended query has no more results coming, so nothing is
      // left to consume the flag; clearing it here (rather than leaving it
      // set on a runner instance that could in principle be reused) is
      // belt-and-braces against it outliving this consume loop.
      this.interruptedWithPendingPermission = false;
      this.setStatus('exited');
    } catch (error) {
      this.interruptedWithPendingPermission = false;
      // The status detail carries the one-line text a client can render; the
      // log gets the stack, which is the part that says where it broke.
      log('error', `claude-sdk consume loop failed: ${describeError(error)}`);
      this.setStatus('error', String(error));
    }
  }

  /**
   * A turn with no attachments goes over as a plain string, byte for byte what
   * this runner has always sent. With attachments it becomes a content-block
   * array, prose first: that ordering was measured round-tripping through the
   * SDK and lands in the transcript verbatim, so the file on disk and the
   * model's view of the turn agree.
   *
   * An attachment-only turn carries no text block at all. The composer lets a
   * user send attachments with nothing typed, and the Messages API rejects an
   * empty text block — a rejection that arrives as assistant prose beginning
   * "API Error: 400" under a result whose subtype is still "success", so
   * nothing downstream could tell it from an answer. The corpus agrees on the
   * shape: across 1272 transcripts and 34,648 user block-array records, an
   * empty text block appears zero times, while an attachment-only turn written
   * by Claude Code itself is the image block alone.
   */
  send(text: string, attachments?: readonly UserContentBlock[]): void {
    this.lastAssistantError = undefined;
    this.lastAssistantErrorText = undefined;
    this.setStatus('running');
    const prose = text.trim() === '' ? [] : [{ type: 'text' as const, text }];
    const content =
      attachments === undefined || attachments.length === 0
        ? text
        : [...prose, ...attachments];
    this.input.push({
      type: 'user',
      message: { role: 'user', content },
      parent_tool_use_id: null,
    } as SDKUserMessage);
  }

  private onCanUseTool(
    toolName: string,
    input: Record<string, unknown>,
    signal: AbortSignal,
    agentId: string | undefined,
    toolUseId: string | undefined,
  ): Promise<PermissionResult> {
    const requestId = randomUUID();
    this.setStatus('needs-input');
    return new Promise<PermissionResult>((resolve) => {
      let pending: PendingPermission;
      const finish = (result: PermissionResult): void => {
        if (this.pendingPermissions.get(requestId) !== pending) return;
        clearTimeout(pending.timer);
        pending.signal.removeEventListener('abort', pending.onAbort);
        this.pendingPermissions.delete(requestId);
        this.events.onPermissionResolved(requestId);
        if (this.pendingPermissions.size === 0 && this.statusValue === 'needs-input') {
          this.setStatus('running');
        }
        resolve(result);
      };
      const timer = setTimeout(() => {
        finish({
          behavior: 'deny',
          message: 'SessionPlane: permission request timed out with no user response',
        });
      }, PERMISSION_TIMEOUT_MS);
      const onAbort = (): void => {
        finish({ behavior: 'deny', message: 'aborted', interrupt: true } as PermissionResult);
      };
      pending = { resolve: finish, timer, input, signal, onAbort };
      this.pendingPermissions.set(requestId, pending);
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      this.events.onPermissionRequest({
        requestId,
        toolName,
        input,
        ...(agentId === undefined ? {} : { agentId }),
        ...(toolUseId === undefined ? {} : { toolUseId }),
      });
    });
  }

  respondPermission(requestId: string, decision: PermissionDecision): boolean {
    const pending = this.pendingPermissions.get(requestId);
    if (pending === undefined) return false;
    if (decision.behavior === 'allow') {
      pending.resolve({
        behavior: 'allow',
        updatedInput: (decision.updatedInput ?? pending.input) as Record<string, unknown>,
      });
    } else {
      pending.resolve({
        behavior: 'deny',
        message: decision.message ?? 'denied by user',
      });
    }
    return true;
  }

  async setPermissionMode(mode: string): Promise<void> {
    if (this.queryHandle === undefined) throw new Error('runner not started');
    if (!isPermissionMode(mode)) {
      throw new Error(`unsupported permission mode '${mode}'`);
    }
    await this.queryHandle.setPermissionMode(mode);
    this.notePermissionMode(mode);
  }

  async setModel(model: string): Promise<void> {
    if (this.queryHandle === undefined) throw new Error('runner not started');
    await this.queryHandle.setModel(model);
    this.noteModel(model);
  }

  async listModels(): Promise<ModelChoice[]> {
    if (this.queryHandle === undefined) throw new Error('runner not started');
    if (this.modelListCache === undefined) {
      const models = await this.queryHandle.supportedModels();
      this.modelListCache = models.map((info) => {
        const choice: ModelChoice = { value: info.value, displayName: info.displayName };
        if (info.description.length > 0) choice.description = info.description;
        return choice;
      });
    }
    return this.modelListCache;
  }

  async getContextUsage(): Promise<RunnerContextUsage> {
    if (this.queryHandle === undefined) throw new Error('runner not started');
    const usage = await this.queryHandle.getContextUsage();
    return { usedTokens: usage.totalTokens, maxTokens: usage.maxTokens };
  }

  /** Emit onModelChanged only when the model actually changed. */
  private noteModel(model: string): void {
    if (model === this.currentModel) return;
    this.currentModel = model;
    this.events.onModelChanged?.(model);
  }

  /** Emit onPermissionModeChanged only when the mode actually changed. */
  private notePermissionMode(mode: string): void {
    if (mode === this.currentPermissionMode) return;
    this.currentPermissionMode = mode;
    this.events.onPermissionModeChanged?.(mode);
  }

  /** Report what the finished turn brought the run's spend to. */
  private noteCost(result: SDKResultMessage): void {
    const costUsd = costUsdOfResult(result);
    if (costUsd === undefined) return;
    this.events.onCostUsd?.(costUsd);
  }

  /**
   * Best-effort context meter update after a turn. Prefers the SDK's live
   * breakdown; when that fails, falls back to the result message itself:
   * its main-loop usage approximates current occupancy and modelUsage
   * carries the context window size.
   */
  private async refreshContextUsage(result: SDKResultMessage): Promise<void> {
    try {
      const usage = await this.getContextUsage();
      this.events.onContextUsage?.(usage);
      return;
    } catch {
      // Fall through to the result-derived approximation.
    }
    const turnUsage = result.usage;
    const usedTokens =
      (turnUsage.input_tokens ?? 0) +
      (turnUsage.cache_read_input_tokens ?? 0) +
      (turnUsage.cache_creation_input_tokens ?? 0) +
      (turnUsage.output_tokens ?? 0);
    if (usedTokens <= 0) return;
    // The window size that matters is the main-loop model's; subagents may run
    // on larger-window models whose entries would inflate the denominator.
    // Only when the current model has no modelUsage entry, fall back to the
    // largest window seen.
    let maxTokens = 0;
    const currentEntry =
      this.currentModel !== undefined ? result.modelUsage[this.currentModel] : undefined;
    if (currentEntry !== undefined) {
      maxTokens = currentEntry.contextWindow;
    } else {
      for (const entry of Object.values(result.modelUsage)) {
        if (entry.contextWindow > maxTokens) maxTokens = entry.contextWindow;
      }
    }
    const usage: RunnerContextUsage = { usedTokens };
    if (maxTokens > 0) usage.maxTokens = maxTokens;
    this.events.onContextUsage?.(usage);
  }

  tasks(): TaskSummary[] {
    return this.taskTracker.list();
  }

  /**
   * Stop one delegated task. The SDK addresses tasks by the task_id its
   * task_started/task_notification events carry, which is exactly what the
   * tracker holds — so an id we do not know is refused here rather than
   * forwarded and left to fail somewhere less legible.
   *
   * A task that has already settled is refused too: the substrate would have
   * nothing to stop, and reporting success would tell a client its cancel
   * landed when nothing happened.
   */
  async stopTask(taskId: string): Promise<boolean> {
    if (this.queryHandle === undefined) return false;
    if (!this.taskTracker.isRunning(taskId)) return false;
    await this.queryHandle.stopTask(taskId);
    return true;
  }

  async interrupt(): Promise<void> {
    // A pending permission request forces setStatus to report 'needs-input'
    // regardless of what it's asked to set (see the override above), so the
    // 'idle' below would otherwise be silently overridden back to
    // 'needs-input' and stay there until PERMISSION_TIMEOUT_MS elapses --
    // even though the turn asking for permission has already been
    // interrupted. Deny every pending request first, the same way stop()
    // does, so nothing is left outstanding by the time status is set.
    //
    // Denying with `interrupt: true` gives the CLI an abort reason of
    // 'permission-stop', which the CLI (as of v2.1.283) reports not as a
    // plain abort but as a turn-ending result of subtype
    // 'error_during_execution'. That result is still in flight when this
    // method returns and arrives later on the consume loop; recorded here so
    // it can be read as the ordinary interrupt it is rather than a fresh
    // failure (see the 'result' case in consume()).
    if (this.pendingPermissions.size > 0) this.interruptedWithPendingPermission = true;
    for (const pending of [...this.pendingPermissions.values()]) {
      pending.resolve({ behavior: 'deny', message: 'the turn was interrupted', interrupt: true } as PermissionResult);
    }
    await this.queryHandle?.interrupt();
    this.setStatus('idle');
  }

  async stop(): Promise<void> {
    for (const pending of [...this.pendingPermissions.values()]) {
      pending.resolve({ behavior: 'deny', message: 'runner stopped' });
    }
    // With PER_TASK_STOP_AFFORDANCE declared, interrupt() below only ends the
    // current turn and spares background tasks/subagents -- ending the
    // session is the documented way to kill them, so each running task is
    // stopped explicitly first. Calls go out concurrently and are raced
    // against STOP_TASKS_TIMEOUT_MS: stopTask has no timeout of its own, and
    // a wedged or already-exited CLI must not block the input.close() and
    // interrupt() below, which have to run regardless of whether every stop
    // confirmed.
    if (this.queryHandle !== undefined) {
      const handle = this.queryHandle;
      const runningTaskIds = this.taskTracker
        .list()
        .filter((task) => task.state === 'running')
        .map((task) => task.taskId);
      if (runningTaskIds.length > 0) {
        // allSettled: one task's rejection (already settled, or the process
        // is already gone) must not stop the others from being requested.
        const stopCalls = Promise.allSettled(
          runningTaskIds.map((taskId) => handle.stopTask(taskId)),
        );
        let timer: ReturnType<typeof setTimeout> | undefined;
        const bound = new Promise<void>((resolve) => {
          timer = setTimeout(resolve, STOP_TASKS_TIMEOUT_MS);
        });
        try {
          await Promise.race([stopCalls, bound]);
        } finally {
          clearTimeout(timer);
        }
      }
    }
    // Task ids belong to the CLI process this runner drove; once it is gone
    // none of them address anything, so the list goes rather than going stale.
    this.taskTracker.reset();
    this.events.onTasksChanged?.([]);
    this.input.close();
    try {
      await this.queryHandle?.interrupt();
    } catch {
      // The query already ended -- process exited or turn already
      // settled -- so there is nothing left to interrupt.
    }
    this.setStatus('exited');
    await this.consumeLoop?.catch(() => undefined);
  }
}
