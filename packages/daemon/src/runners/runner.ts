// Runner: the substrate abstraction. One implementation per way of driving an
// agent (Claude SDK now; claude-cli stream-json, codex, remote later).
//
// Completed conversation items are NOT the runner's job — they flow from the
// transcript on disk through SessionFeed, identically for attached and
// external sessions. The runner owns lifecycle, input, streaming deltas,
// permission requests, and turn status.

import type { TaskSummary } from '@sessionplane/protocol';

import type { UserContentBlock } from '../attachments.js';
import type { ResolvedProfile } from '../provider-profile.js';

export type RunnerStatus = 'starting' | 'idle' | 'running' | 'needs-input' | 'error' | 'exited';

/**
 * Structured detail for a status transition into 'error', carrying whatever
 * the substrate handed the runner about *why* — never free text, so a
 * consumer (the provider-fallback classifier in particular) can match on
 * codes rather than parsing prose. All fields are optional because not every
 * substrate, and not every failure within one substrate, surfaces all three:
 * a transport-level failure may carry none of them.
 */
export interface RunnerStatusError {
  /** HTTP status code the substrate's API call returned, if any. */
  httpStatus?: number;
  /** A substrate-defined error code/reason string (not the message prose). */
  errorCode?: string;
  /** A substrate-defined error category, distinct from errorCode where the substrate reports both. */
  errorType?: string;
}

export interface RunnerPermissionRequest {
  requestId: string;
  toolName: string;
  input: unknown;
  /** Provider-reported provenance only; this is not a task control handle. */
  agentId?: string;
  /** Provider-reported provenance only; this is not a task control handle. */
  toolUseId?: string;
}

/** A selectable model as reported by the substrate. */
export interface ModelChoice {
  value: string;
  displayName: string;
  description?: string;
  /** Context window in tokens, only when the provider reports it. */
  contextLength?: number;
  /** Token prices in USD per million tokens, only when the provider reports both. */
  pricing?: import('@sessionplane/protocol').ModelPricing;
}

/** Context-window occupancy for the attached session. */
export type RunnerContextUsage = import('@sessionplane/protocol').ContextUsage;

export interface RunnerEvents {
  /** A user-visible informational notice from a provider capability fallback. */
  onNotice?(message: string): void;
  /**
   * `error` carries structured detail when the substrate handed the runner
   * one; it is only ever populated alongside status 'error'. Optional so
   * every existing onStatus call site keeps compiling unchanged.
   * `recoverable` is only meaningful with status 'error': true means the
   * substrate reported a failed turn but the runner is still alive and
   * answerable, so the owner keeps it attached. Absent or false means the
   * runner's transport is gone.
   */
  onStatus(status: RunnerStatus, detail?: string, error?: RunnerStatusError, recoverable?: boolean): void;
  /** Streaming text growth for the in-flight assistant turn. */
  onDelta(channel: 'text' | 'thinking', textDelta: string): void;
  onPermissionRequest(request: RunnerPermissionRequest): void;
  onPermissionResolved(requestId: string): void;
  /** The substrate reported the session's active model (init or mid-session change). */
  onModelChanged?(model: string): void;
  /** The substrate reported the session's active permission mode. */
  onPermissionModeChanged?(mode: string): void;
  /** Fresh context-window occupancy, typically after a completed turn. */
  onContextUsage?(usage: RunnerContextUsage): void;
  /**
   * Estimated spend for the current run, in US dollars, as the substrate
   * reports it at the end of a turn. A running total, not a per-turn delta:
   * each report supersedes the last rather than adding to it. Runs start over
   * from zero, so a report smaller than the one before it means a new run (or
   * a mid-session reset), not a refund.
   */
  onCostUsd?(costUsd: number): void;
  /**
   * The delegated tasks this runner is tracking, whole-list, after any change
   * to any of them. Replace rather than merge: the runner owns the list and a
   * consumer that merged would keep tasks the runner has already forgotten.
   */
  onTasksChanged?(tasks: TaskSummary[]): void;
}

export interface RunnerStartOptions {
  sessionId: string;
  cwd: string;
  model?: string;
  permissionMode?: string;
  /** True to start a new session with this id instead of resuming one. */
  fresh?: boolean;
  /**
   * Provider profile resolution to launch under, already reduced to concrete
   * launch settings by resolveProfile. Absent leaves the substrate on
   * whatever auth the local CLI already has — the exact code path an
   * unprofiled session has always taken.
   */
  profile?: ResolvedProfile;
}

export interface PermissionDecision {
  behavior: 'allow' | 'deny';
  updatedInput?: unknown;
  message?: string;
}

export interface Runner {
  readonly kind: string;
  readonly status: RunnerStatus;
  /**
   * Whether a foreground turn is active right now, as distinct from
   * `status`, which some runners elevate to 'running' while background
   * tasks/subagents are still going even though the turn itself already
   * ended (see `ClaudeSdkRunner.status`). Control decisions that only care
   * whether there is a turn to interrupt or a plain send would land on an
   * idle substrate (`sessions.interruptAndSend`'s dispatch choice) read this
   * instead of `status`. Optional: a runner that never elevates status this
   * way, and every test fake that predates this field, can omit it; callers
   * fall back to `status !== 'idle'`.
   */
  readonly turnActive?: boolean;
  /**
   * True when the runner accepts a send immediately after `interrupt()`
   * resolves, relying on its own input queue to order the replacement
   * against any turn a background task notification starts in the
   * meantime (Claude SDK: see decision 6.3.A in the agent-lifecycle
   * design). False or omitted means the caller must wait for the runner to
   * actually report idle before sending the replacement, because the
   * substrate's turn stays live past the interrupt acknowledgement until
   * its own terminal event (Codex: decision 6.3.B).
   */
  readonly sendsAfterInterruptAck?: boolean;
  /**
   * Start or resume the substrate. Providers that mint their own session id
   * return it so the daemon can replace its pre-start placeholder key.
   */
  start(options: RunnerStartOptions): Promise<string | void>;
  /**
   * Send a user turn. `attachments` are already-validated content blocks that
   * ride after the prose in the same message; omitting them sends the plain
   * string a runner has always sent.
   */
  send(text: string, attachments?: readonly UserContentBlock[]): void;
  /** Invoke a provider-native conversation compaction when supported. */
  compact?(): Promise<void>;
  /** Set a provider-native conversation title when supported. */
  rename?(name?: string): Promise<void>;
  interrupt(): Promise<void>;
  setPermissionMode(mode: string): Promise<void>;
  /** Switch the model for subsequent turns. Optional: not every substrate supports it. */
  setModel?(model: string): Promise<void>;
  /** Models the substrate can run. Optional: not every substrate can enumerate them. */
  listModels?(): Promise<ModelChoice[]>;
  /** Current context-window occupancy. Optional: not every substrate reports it. */
  getContextUsage?(): Promise<RunnerContextUsage>;
  respondPermission(requestId: string, decision: PermissionDecision): boolean;
  /**
   * Delegated tasks this runner knows about right now. Empty when the
   * substrate reports none; an empty list is a real answer, not an absence.
   */
  tasks?(): TaskSummary[];
  /**
   * Stop one delegated task without ending the turn. Resolves false when the
   * runner has no live task under that id. Optional: not every substrate can
   * address a single task.
   */
  stopTask?(taskId: string): Promise<boolean>;
  stop(): Promise<void>;
}
