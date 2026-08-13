// Core domain types shared by daemon, extension, and webview.
// This package must stay free of Node and VS Code imports.

export interface ProjectRef {
  /** Real absolute path of the project root (never the mangled ~/.claude dir name). */
  rootPath: string;
  /** Display name, usually the basename of rootPath. */
  name: string;
}

export type SessionStatus =
  | 'running' // a turn is in flight
  | 'needs-input' // permission request pending or agent asked a question
  | 'idle' // live process waiting for a prompt
  | 'done' // no live process; conversation ended normally
  | 'error' // job failed, crash detected, or auth required
  | 'unknown';

/** Who owns the live process for this session, if any. */
export type SessionOrigin = 'vsagent' | 'external';

export type SessionLiveness =
  | 'attached' // we host an SDK runner for it
  | 'observed' // a process outside our daemon is running it
  | 'cold'; // no live process

export interface ContextUsage {
  usedTokens: number;
  maxTokens?: number;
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
  project: ProjectRef;
  title: string;
  status: SessionStatus;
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
  /** Path to the transcript file backing this session. */
  transcriptPath: string;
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

export interface ToolFileView {
  /** Absolute path of the file this tool touched, when known. */
  filePath?: string;
  /** Structured diff for Edit/Write tools, straight from toolUseResult.structuredPatch. */
  structuredPatch?: DiffHunk[];
}

export type ChatItem =
  | { kind: 'user'; id: string; text: string; timestamp?: string }
  | { kind: 'assistant-text'; id: string; text: string; model?: string; timestamp?: string }
  | { kind: 'thinking'; id: string; text: string; timestamp?: string }
  | {
      kind: 'tool';
      id: string; // toolUseId
      name: string;
      input: unknown;
      status: 'pending' | 'ok' | 'error';
      result?: ToolResultView;
      file?: ToolFileView;
      timestamp?: string;
    }
  | {
      kind: 'subagent';
      id: string; // toolUseId of the Task call
      agentType: string;
      description: string;
      model?: string;
      status: 'pending' | 'ok' | 'error';
      items: ChatItem[];
      timestamp?: string;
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

export interface DaemonStatus {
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
}

export interface PermissionRequestPayload {
  sessionId: string;
  requestId: string;
  toolName: string;
  input: unknown;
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
