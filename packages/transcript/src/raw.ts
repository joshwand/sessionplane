// Raw transcript line shapes as observed on disk (Claude Code v2.x).
// These are undocumented internals: every field is optional-by-default and the
// parser must tolerate unknown shapes. Field inventory verified against real
// transcripts on 2026-08-10 (CC 2.1.227).

/** Fields shared by full records (user/assistant/attachment/progress/system). */
export interface RawEnvelope {
  uuid?: string;
  parentUuid?: string | null;
  sessionId?: string;
  timestamp?: string;
  cwd?: string;
  gitBranch?: string;
  version?: string;
  isSidechain?: boolean;
  sessionKind?: string;
  agentId?: string;
  slug?: string;
  requestId?: string;
  promptId?: string;
  effort?: string;
  permissionMode?: string;
  /**
   * Set when a record starts a new `parentUuid` chain but continues an earlier
   * one logically — a /compact boundary carries the pre-compaction leaf here.
   * Observed on `system`/`compact_boundary` records and on user records.
   */
  logicalParentUuid?: string | null;
}

export interface RawUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  service_tier?: string;
  [key: string]: unknown;
}

export interface RawContentBlock {
  type?: string; // 'thinking' | 'text' | 'tool_use' | 'tool_result' | 'image' | ...
  // thinking
  thinking?: string;
  signature?: string;
  // text
  text?: string;
  // tool_use
  id?: string;
  name?: string;
  input?: unknown;
  // tool_result
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
  // image / document. Every such block in the corpus is a base64 source
  // carrying media_type and data; url and file_id sources are documented by
  // the Messages API but were not observed on disk.
  source?: RawBlockSource;
  [key: string]: unknown;
}

/** Source of an image or document block. */
export interface RawBlockSource {
  type?: string; // 'base64' | 'url' | 'file' | ...
  media_type?: string;
  data?: string;
  url?: string;
  [key: string]: unknown;
}

export interface RawMessage {
  role?: string;
  model?: string;
  id?: string;
  content?: string | RawContentBlock[];
  stop_reason?: string | null;
  usage?: RawUsage;
  [key: string]: unknown;
}

export interface RawStructuredPatchHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];
}

/** Rich sibling of a tool_result user record. Shape varies by tool. */
export interface RawToolUseResult {
  stdout?: string;
  stderr?: string;
  interrupted?: boolean;
  isImage?: boolean;
  filePath?: string;
  structuredPatch?: RawStructuredPatchHunk[];
  persistedOutputPath?: string;
  persistedOutputSize?: number;
  [key: string]: unknown;
}

export interface RawAssistantLine extends RawEnvelope {
  type: 'assistant';
  message?: RawMessage;
  isApiErrorMessage?: boolean;
}

export interface RawUserLine extends RawEnvelope {
  type: 'user';
  message?: RawMessage;
  toolUseResult?: RawToolUseResult | string;
  sourceToolAssistantUUID?: string;
  isCompactSummary?: boolean;
  /**
   * CC's flag for records it injected itself rather than the person typing:
   * slash-command caveats, skill preambles, hook feedback. Never a user turn.
   */
  isMeta?: boolean;
  isVisibleInTranscriptOnly?: boolean;
  origin?: { kind?: string };
  promptSource?: string;
}

export interface RawAttachmentLine extends RawEnvelope {
  type: 'attachment';
  attachment?: { type?: string; [key: string]: unknown };
}

export interface RawProgressLine extends RawEnvelope {
  type: 'progress';
  data?: { type?: string; [key: string]: unknown };
  parentToolUseID?: string;
  toolUseID?: string;
}

export interface RawSystemLine extends RawEnvelope {
  type: 'system';
  subtype?: string;
  content?: string;
  level?: string | null;
  toolUseID?: string;
}

/**
 * Bare state markers appended over time; per key, last one wins.
 * They carry no uuid/parentUuid.
 */
export interface RawMarkerLine {
  type:
    | 'summary'
    | 'ai-title'
    | 'custom-title'
    | 'last-prompt'
    | 'mode'
    | 'permission-mode'
    | 'agent-name'
    | 'agent-setting'
    | 'worktree-state'
    | 'relocated'
    | 'pr-link'
    | 'queue-operation'
    | 'file-history-snapshot'
    | 'file-history-delta';
  sessionId?: string;
  // summary
  summary?: string;
  leafUuid?: string;
  // titles
  aiTitle?: string;
  customTitle?: string;
  agentName?: string;
  agentSetting?: string;
  // modes
  mode?: string;
  permissionMode?: string;
  // worktree / relocation
  worktreeSession?: {
    originalCwd?: string;
    worktreePath?: string;
    worktreeName?: string;
    worktreeBranch?: string;
    [key: string]: unknown;
  };
  relocatedCwd?: string;
  // pr-link
  prNumber?: number;
  prUrl?: string;
  prRepository?: string;
  // file-history
  messageId?: string;
  snapshotMessageId?: string;
  trackingPath?: string;
  backup?: {
    backupFileName?: string | null;
    version?: number;
    backupTime?: string;
    realParentDir?: string;
  };
  [key: string]: unknown;
}

export const MARKER_TYPES: ReadonlySet<string> = new Set([
  'summary',
  'ai-title',
  'custom-title',
  'last-prompt',
  'mode',
  'permission-mode',
  'agent-name',
  'agent-setting',
  'worktree-state',
  'relocated',
  'pr-link',
  'queue-operation',
  'file-history-snapshot',
  'file-history-delta',
]);
