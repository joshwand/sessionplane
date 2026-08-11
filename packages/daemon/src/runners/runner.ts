// Runner: the substrate abstraction. One implementation per way of driving an
// agent (Claude SDK now; claude-cli stream-json, codex, remote later).
//
// Completed conversation items are NOT the runner's job — they flow from the
// transcript on disk through SessionFeed, identically for attached and
// external sessions. The runner owns lifecycle, input, streaming deltas,
// permission requests, and turn status.

export type RunnerStatus = 'starting' | 'idle' | 'running' | 'needs-input' | 'error' | 'exited';

export interface RunnerPermissionRequest {
  requestId: string;
  toolName: string;
  input: unknown;
}

export interface RunnerEvents {
  onStatus(status: RunnerStatus, detail?: string): void;
  /** Streaming text growth for the in-flight assistant turn. */
  onDelta(channel: 'text' | 'thinking', textDelta: string): void;
  onPermissionRequest(request: RunnerPermissionRequest): void;
  onPermissionResolved(requestId: string): void;
}

export interface RunnerStartOptions {
  sessionId: string;
  cwd: string;
  model?: string;
  permissionMode?: string;
  /** True to start a new session with this id instead of resuming one. */
  fresh?: boolean;
}

export interface PermissionDecision {
  behavior: 'allow' | 'deny';
  updatedInput?: unknown;
  message?: string;
}

export interface Runner {
  readonly kind: string;
  readonly status: RunnerStatus;
  start(options: RunnerStartOptions): Promise<void>;
  send(text: string): void;
  interrupt(): Promise<void>;
  setPermissionMode(mode: string): Promise<void>;
  respondPermission(requestId: string, decision: PermissionDecision): boolean;
  stop(): Promise<void>;
}
