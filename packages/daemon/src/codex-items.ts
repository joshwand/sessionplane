import type { ChatItem, DiffHunk, ToolResultView } from '@sessionplane/protocol';
import type { ThreadItem } from './generated/codex/v2/ThreadItem.js';

// Compile-time coverage check when the vendored protocol grows.
export const codexItemTypes = {
  userMessage: true, hookPrompt: true, agentMessage: true, functionCallOutput: true,
  plan: true, reasoning: true, commandExecution: true, fileChange: true, mcpToolCall: true,
  dynamicToolCall: true, collabAgentToolCall: true, subAgentActivity: true, webSearch: true,
  imageView: true, sleep: true, imageGeneration: true, enteredReviewMode: true,
  exitedReviewMode: true, contextCompaction: true,
} satisfies Record<ThreadItem['type'], true>;

type JsonObject = Record<string, unknown>;

function object(value: unknown): JsonObject | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonObject)
    : undefined;
}

function string(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function idFor(item: JsonObject, fallback: string): string {
  return string(item.id) ?? fallback;
}

function isoTimestamp(value: unknown): string | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  try {
    return new Date(value * 1_000).toISOString();
  } catch {
    return undefined;
  }
}

function json(value: unknown): string {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2) ?? '';
  } catch {
    return '[Unserializable Codex item]';
  }
}

function status(value: unknown): 'pending' | 'ok' | 'error' {
  if (value === 'failed' || value === 'error' || value === 'declined') return 'error';
  if (value === 'inProgress' || value === 'pending' || value === 'running') return 'pending';
  return 'ok';
}

function resultText(value: unknown): ToolResultView | undefined {
  if (value === null || value === undefined) return undefined;
  const text = json(value);
  return text.length > 0 ? { text } : undefined;
}

function diffHunks(diff: string): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  for (const line of diff.split('\n')) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (header) {
      hunks.push({ oldStart: Number(header[1]), oldLines: Number(header[2] ?? 1),
        newStart: Number(header[3]), newLines: Number(header[4] ?? 1), lines: [] });
    } else if (hunks.length > 0 && /^[ +\\-]/.test(line)) {
      hunks[hunks.length - 1]!.lines.push(line);
    }
  }
  return hunks;
}

/** Convert one Codex app-server ThreadItem into the provider-neutral feed shape. */
export function codexItemToChatItem(
  value: unknown,
  fallbackId = 'codex-item',
  timestamp?: string,
): ChatItem {
  const item = object(value);
  if (!item) {
    return { kind: 'system', id: fallbackId, subtype: 'codex-unknown', text: json(value), ...(timestamp ? { timestamp } : {}) };
  }

  const type = string(item.type);
  const id = idFor(item, fallbackId);
  const timed = timestamp ? { timestamp } : {};

  const noticeLabels: Record<string, string> = {
    warning: 'Codex warning',
    error: 'Codex error',
    deprecationNotice: 'Codex deprecation notice',
    configWarning: 'Codex configuration warning',
  };
  const noticeLabel = type !== undefined && Object.hasOwn(noticeLabels, type) ? noticeLabels[type] : undefined;
  if (noticeLabel !== undefined) {
    const message = string(object(item.error)?.message) ?? string(item.message) ?? string(item.summary);
    const details = string(item.details);
    const parts = [message, details].filter((part): part is string => part !== undefined && part.length > 0);
    return { kind: 'system', id, subtype: noticeLabel,
      text: parts.length > 0 ? [...new Set(parts)].join('\n\n') : json(item), ...timed };
  }

  if (type === 'userMessage') {
    const content = Array.isArray(item.content) ? item.content : [];
    const text = content
      .map((part) => object(part))
      .filter((part): part is JsonObject => part !== undefined)
      .map((part) => part.type === 'text' ? string(part.text) ?? '' : typeof part.type === 'string' ? `[${part.type}]` : '')
      .filter(Boolean)
      .join('\n');
    return { kind: 'user', id, text, ...timed };
  }

  if (type === 'agentMessage') {
    return { kind: 'assistant-text', id, text: string(item.text) ?? '', ...timed };
  }

  if (type === 'reasoning') {
    const summary = Array.isArray(item.summary) ? item.summary.filter((x): x is string => typeof x === 'string') : [];
    const content = Array.isArray(item.content) ? item.content.filter((x): x is string => typeof x === 'string') : [];
    return { kind: 'thinking', id, text: [...summary, ...content].join('\n'), ...timed };
  }

  if (type === 'plan') {
    return { kind: 'system', id, subtype: 'plan', text: string(item.text) ?? '', ...timed };
  }

  if (type === 'commandExecution') {
    const toolStatus = status(item.status);
    const output = string(item.aggregatedOutput);
    const result: ToolResultView | undefined = output === undefined
      ? undefined
      : { text: output, ...(toolStatus === 'error' ? { isError: true } : {}) };
    return {
      kind: 'tool', id, name: 'commandExecution',
      input: { command: string(item.command) ?? '', cwd: string(item.cwd) },
      status: toolStatus, ...(result ? { result } : {}), ...timed,
    };
  }

  if (type === 'fileChange') {
    const files = (Array.isArray(item.changes) ? item.changes : []).flatMap(raw => {
      const change = object(raw);
      if (typeof change?.path !== 'string') return [];
      const diff = string(change.diff) ?? '';
      const structuredPatch = diffHunks(diff);
      const kind = object(change.kind);
      const changeKind: 'add' | 'delete' | 'update' | undefined = kind?.type === 'add' || kind?.type === 'delete' || kind?.type === 'update' ? kind.type : undefined;
      const moved = string(kind?.move_path);
      return [{ filePath: string(object(change.kind)?.move_path) ?? change.path, structuredPatch,
        ...(changeKind ? { changeKind } : {}), ...(moved ? { previousPath: change.path } : {}),
        ...(structuredPatch.length === 0 && diff ? { diffText: diff } : {}) }];
    });
    return {
      kind: 'tool', id, name: 'fileChange', input: { changes: item.changes ?? [] },
      files,
      status: status(item.status), ...(typeof item.aggregatedOutput === 'string' ? { result: { text: item.aggregatedOutput } } : {}), ...timed,
    };
  }

  if (type === 'mcpToolCall') {
    const server = string(item.server) ?? 'mcp';
    const tool = string(item.tool) ?? 'tool';
    const toolStatus = status(item.status);
    const rawResult = item.error ?? item.result;
    const result = resultText(rawResult);
    if (result && toolStatus === 'error') result.isError = true;
    return {
      kind: 'tool', id, name: `${server}.${tool}`, input: item.arguments,
      status: toolStatus, ...(result ? { result } : {}), ...timed,
    };
  }

  if (type === 'dynamicToolCall' || type === 'collabAgentToolCall' || type === 'functionCallOutput') {
    const toolStatus = item.success === false ? 'error' : status(item.status);
    const result = resultText(item.output ?? item.contentItems ?? item.agentsStates);
    if (result && toolStatus === 'error') result.isError = true;
    return { kind: 'tool', id, name: string(item.tool) ?? string(item.name) ?? type,
      input: item.arguments ?? { prompt: item.prompt, receiverThreadIds: item.receiverThreadIds },
      status: toolStatus, ...(result ? { result } : {}), ...timed };
  }
  if (type === 'webSearch' || type === 'imageView' || type === 'imageGeneration' || type === 'sleep') {
    const result = resultText(item.failure ?? item.results ?? item.result);
    return { kind: 'tool', id, name: type, input: type === 'webSearch'
      ? { query: item.query, action: item.action } : type === 'imageView' ? { path: item.path }
      : type === 'sleep' ? { durationMs: item.durationMs } : { prompt: item.revisedPrompt, savedPath: item.savedPath },
      status: item.failure ? 'error' : status(item.status), ...(result ? { result } : {}), ...timed };
  }
  if (type === 'enteredReviewMode' || type === 'exitedReviewMode') {
    return { kind: 'system', id, subtype: type, text: string(item.review) ?? '', ...timed };
  }
  if (type === 'contextCompaction') {
    return { kind: 'system', id, subtype: 'contextCompaction', text: 'Conversation context compacted', ...timed };
  }
  if (type === 'subAgentActivity') {
    return { kind: 'subagent', id, agentType: 'Codex', description: string(item.agentPath) ?? 'Subagent',
      ...(typeof item.agentThreadId === 'string' ? { agentId: item.agentThreadId } : {}),
      status: item.kind === 'completed' ? 'ok' : item.kind === 'interrupted' ? 'error' : 'pending', items: [], ...timed };
  }
  if (type === 'hookPrompt') {
    return { kind: 'system', id, subtype: type, text: json(item.fragments), ...timed };
  }

  return {
    kind: 'system', id, subtype: type ? `codex-${type}` : 'codex-unknown',
    text: json(item), ...timed,
  };
}

/** Normalize the turns returned by thread/read(includeTurns: true) or thread/resume. */
export function codexTurnsToChatItems(value: unknown): ChatItem[] {
  if (!Array.isArray(value)) return [];
  const result: ChatItem[] = [];
  for (const [turnIndex, rawTurn] of value.entries()) {
    const turn = object(rawTurn);
    if (!turn || !Array.isArray(turn.items)) continue;
    const timestamp = isoTimestamp(turn.startedAt);
    for (const [itemIndex, item] of turn.items.entries()) {
      result.push(codexItemToChatItem(item, `codex-${turnIndex}-${itemIndex}`, timestamp));
    }
  }
  return result;
}

/** Normalize a complete Codex Thread response. Malformed and partial responses are safe. */
export function codexThreadToChatItems(value: unknown): ChatItem[] {
  const thread = object(value);
  return codexTurnsToChatItems(thread?.turns);
}
