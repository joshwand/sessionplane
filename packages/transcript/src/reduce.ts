// Reduce an ordered chain of transcript records into ChatItems — the rendering
// units the webview consumes. The same reducer serves cold transcript loads and
// (later) live SDK streams, so rendering is identical in both paths.

import type { ChatItem, DiffHunk, ToolFileView, ToolResultView } from '@vsagent/protocol';

import type { RawContentBlock, RawToolUseResult } from './raw.js';
import { summarizeChain } from './summary.js';
import type { RecordLine } from './tree.js';

export interface SubagentSource {
  /** toolUseId of the Task call that spawned this subagent. */
  toolUseId: string;
  /**
   * Sidecar id from the transcript filename, when the sidecar was located.
   * The same string the running CLI uses as this subagent's task id.
   */
  agentId?: string;
  agentType: string;
  description: string;
  model?: string;
  /** The subagent's own chain, already reduced. */
  items: ChatItem[];
}

export interface ReduceOptions {
  /** Reduced subagent conversations keyed by spawning toolUseId. */
  subagents?: Map<string, SubagentSource>;
  /**
   * Mixed into fallback ids for records without a uuid. Each backward page is
   * reduced by its own ChainReducer whose item indices restart at 0, so pages
   * reduced without a namespace could mint colliding fallback ids; callers
   * paging a transcript pass a per-page value (e.g. the page's byte offset).
   */
  idNamespace?: string;
}

const INLINE_RESULT_LIMIT = 20_000;

export interface FeedResult {
  /** Items appended to the conversation by this record. */
  appended: ChatItem[];
  /** Previously-emitted items mutated by this record (e.g. tool results). */
  updated: ChatItem[];
}

/**
 * Stateful reducer: feed records one at a time (cold chain walk or live tail)
 * and receive appended/updated items suitable for chat.append / chat.replace.
 */
export class ChainReducer {
  readonly items: ChatItem[] = [];
  private readonly toolItems = new Map<string, Extract<ChatItem, { kind: 'tool' }>>();
  private readonly subagentItems = new Map<string, Extract<ChatItem, { kind: 'subagent' }>>();

  constructor(private readonly options: ReduceOptions = {}) {}

  feed(record: RecordLine): FeedResult {
    const before = this.items.length;
    const updated: ChatItem[] = [];
    switch (record.kind) {
      case 'assistant':
        reduceAssistant(record, this.items, this.toolItems, this.subagentItems, this.options);
        break;
      case 'user':
        reduceUser(
          record,
          this.items,
          this.toolItems,
          this.subagentItems,
          updated,
          this.options.idNamespace,
        );
        break;
      case 'system':
        reduceSystem(record, this.items, this.options.idNamespace);
        break;
      case 'attachment':
      case 'progress':
        // Injected context and hook progress: hidden from the conversation view.
        break;
    }
    return { appended: this.items.slice(before), updated };
  }
}

export function reduceChain(chain: RecordLine[], options: ReduceOptions = {}): ChatItem[] {
  const reducer = new ChainReducer(options);
  for (const record of chain) reducer.feed(record);
  return reducer.items;
}

function reduceAssistant(
  record: Extract<RecordLine, { kind: 'assistant' }>,
  items: ChatItem[],
  toolItems: Map<string, Extract<ChatItem, { kind: 'tool' }>>,
  subagentItems: Map<string, Extract<ChatItem, { kind: 'subagent' }>>,
  options: ReduceOptions,
): void {
  const line = record.line;
  const timestamp = line.timestamp;
  const model = line.message?.model;
  const content = line.message?.content;

  if (line.isApiErrorMessage === true) {
    const text = typeof content === 'string' ? content : blocksText(content);
    items.push(
      withTimestamp(
        { kind: 'system', id: idFor(line.uuid, items, options.idNamespace), subtype: 'api-error', text },
        timestamp,
      ),
    );
    return;
  }

  const blocks: RawContentBlock[] =
    typeof content === 'string'
      ? [{ type: 'text', text: content }]
      : Array.isArray(content)
        ? content
        : [];

  // Fallback stem for block ids on uuid-less records; namespaced so blocks
  // from separately reduced pages cannot mint the same id.
  const anonymousStem = options.idNamespace === undefined ? 'a' : `a:${options.idNamespace}`;
  let blockIndex = 0;
  for (const block of blocks) {
    const id = `${line.uuid ?? anonymousStem}:${blockIndex}`;
    blockIndex += 1;
    switch (block.type) {
      case 'thinking': {
        const text = typeof block.thinking === 'string' ? block.thinking : '';
        if (text.length > 0) items.push(withTimestamp({ kind: 'thinking', id, text }, timestamp));
        break;
      }
      case 'text': {
        const text = typeof block.text === 'string' ? block.text : '';
        if (text.length > 0) {
          const item: Extract<ChatItem, { kind: 'assistant-text' }> = { kind: 'assistant-text', id, text };
          if (typeof model === 'string') item.model = model;
          items.push(withTimestamp(item, timestamp));
        }
        break;
      }
      case 'tool_use': {
        const toolUseId = typeof block.id === 'string' ? block.id : id;
        const name = typeof block.name === 'string' ? block.name : 'unknown-tool';
        const subagent = options.subagents?.get(toolUseId);
        if (subagent !== undefined) {
          const item: Extract<ChatItem, { kind: 'subagent' }> = {
            kind: 'subagent',
            id: toolUseId,
            agentType: subagent.agentType,
            description: subagent.description,
            status: 'pending',
            items: subagent.items,
            summary: summarizeChain(subagent.items),
          };
          if (subagent.agentId !== undefined) item.agentId = subagent.agentId;
          if (subagent.model !== undefined) item.model = subagent.model;
          items.push(withTimestamp(item, timestamp));
          subagentItems.set(toolUseId, item);
        } else {
          const item: Extract<ChatItem, { kind: 'tool' }> = {
            kind: 'tool',
            id: toolUseId,
            name,
            input: block.input,
            status: 'pending',
          };
          items.push(withTimestamp(item, timestamp));
          toolItems.set(toolUseId, item);
        }
        break;
      }
      default:
        // image and unknown block types: skip in v1 (image support arrives with the webview).
        break;
    }
  }
}

function reduceUser(
  record: Extract<RecordLine, { kind: 'user' }>,
  items: ChatItem[],
  toolItems: Map<string, Extract<ChatItem, { kind: 'tool' }>>,
  subagentItems: Map<string, Extract<ChatItem, { kind: 'subagent' }>>,
  updated: ChatItem[] = [],
  idNamespace?: string,
): void {
  const line = record.line;
  const timestamp = line.timestamp;
  const content = line.message?.content;

  if (line.isCompactSummary === true) {
    const text = typeof content === 'string' ? content : blocksText(content);
    items.push(
      withTimestamp(
        { kind: 'compaction', id: idFor(line.uuid, items, idNamespace), summary: text },
        timestamp,
      ),
    );
    return;
  }

  if (typeof content === 'string') {
    items.push(
      withTimestamp(
        { kind: 'user', id: idFor(line.uuid, items, idNamespace), text: content },
        timestamp,
      ),
    );
    return;
  }
  if (!Array.isArray(content)) return;

  const textParts: string[] = [];
  for (const block of content) {
    if (block.type === 'tool_result') {
      const toolUseId = typeof block.tool_use_id === 'string' ? block.tool_use_id : undefined;
      if (toolUseId === undefined) continue;
      const view = resultView(block, line.toolUseResult);
      const tool = toolItems.get(toolUseId);
      if (tool) {
        tool.result = view.result;
        tool.status = view.isError ? 'error' : 'ok';
        if (view.file !== undefined) tool.file = view.file;
        // The call and its return are separate records; keeping both ends
        // lets a chain be measured over the time the tool actually took.
        if (timestamp !== undefined) tool.completedAt = timestamp;
        updated.push(tool);
      } else {
        const subagent = subagentItems.get(toolUseId);
        if (subagent) {
          subagent.status = view.isError ? 'error' : 'ok';
          updated.push(subagent);
        }
      }
    } else if (block.type === 'text' && typeof block.text === 'string') {
      textParts.push(block.text);
    }
  }
  if (textParts.length > 0) {
    items.push(
      withTimestamp(
        { kind: 'user', id: idFor(line.uuid, items, idNamespace), text: textParts.join('\n') },
        timestamp,
      ),
    );
  }
}

function reduceSystem(
  record: Extract<RecordLine, { kind: 'system' }>,
  items: ChatItem[],
  idNamespace?: string,
): void {
  const line = record.line;
  // Hook summaries and turn timings are noise; local command output is worth showing.
  if (line.subtype !== 'local_command') return;
  const text = typeof line.content === 'string' ? line.content : '';
  if (text.length === 0) return;
  const item: Extract<ChatItem, { kind: 'system' }> = {
    kind: 'system',
    id: idFor(line.uuid, items, idNamespace),
    text,
  };
  if (line.subtype !== undefined) item.subtype = line.subtype;
  items.push(withTimestamp(item, line.timestamp));
}

interface ResultViewParts {
  result: ToolResultView;
  isError: boolean;
  file?: ToolFileView;
}

function resultView(
  block: RawContentBlock,
  rich: RawToolUseResult | string | undefined,
): ResultViewParts {
  const isError = block.is_error === true;
  const result: ToolResultView = {};
  if (isError) result.isError = true;

  if (typeof rich === 'object' && rich !== null) {
    if (typeof rich.stdout === 'string' && rich.stdout.length > 0) {
      result.stdout = truncate(rich.stdout);
    }
    if (typeof rich.stderr === 'string' && rich.stderr.length > 0) {
      result.stderr = truncate(rich.stderr);
    }
    if (typeof rich.persistedOutputPath === 'string') {
      result.persistedOutputPath = rich.persistedOutputPath;
    }
    const file: ToolFileView = {};
    if (typeof rich.filePath === 'string') file.filePath = rich.filePath;
    if (Array.isArray(rich.structuredPatch)) {
      file.structuredPatch = rich.structuredPatch.filter(isDiffHunk);
    }
    if (file.filePath !== undefined || (file.structuredPatch?.length ?? 0) > 0) {
      if (result.stdout === undefined && result.stderr === undefined) {
        // File tools: the patch is the payload; no need for raw text too.
        return { result, isError, file };
      }
      return { result, isError, file };
    }
  }

  if (result.stdout === undefined && result.stderr === undefined) {
    const text = renderResultContent(block.content);
    if (text.length > 0) result.text = truncate(text);
  }
  return { result, isError };
}

function renderResultContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) =>
        typeof part === 'object' && part !== null && typeof (part as RawContentBlock).text === 'string'
          ? ((part as RawContentBlock).text as string)
          : '',
      )
      .filter((s) => s.length > 0)
      .join('\n');
  }
  return '';
}

function isDiffHunk(value: unknown): value is DiffHunk {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as DiffHunk).oldStart === 'number' &&
    Array.isArray((value as DiffHunk).lines)
  );
}

function truncate(text: string): string {
  if (text.length <= INLINE_RESULT_LIMIT) return text;
  return `${text.slice(0, INLINE_RESULT_LIMIT)}\n… [truncated ${text.length - INLINE_RESULT_LIMIT} chars]`;
}

function blocksText(content: string | RawContentBlock[] | undefined): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((b) => (typeof b.text === 'string' ? b.text : typeof b.thinking === 'string' ? b.thinking : ''))
    .filter((s) => s.length > 0)
    .join('\n');
}

function idFor(uuid: string | undefined, items: ChatItem[], namespace?: string): string {
  if (uuid !== undefined) return uuid;
  return namespace === undefined ? `anon:${items.length}` : `anon:${namespace}:${items.length}`;
}

function withTimestamp<T extends ChatItem>(item: T, timestamp: string | undefined): T {
  if (timestamp !== undefined) (item as { timestamp?: string }).timestamp = timestamp;
  return item;
}
