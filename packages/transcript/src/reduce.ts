// Reduce an ordered chain of transcript records into ChatItems — the rendering
// units the webview consumes. The same reducer serves cold transcript loads and
// (later) live SDK streams, so rendering is identical in both paths.

import {
  TODO_WRITE_TOOL,
  isImageMediaType,
  type ChatAttachment,
  type ChatAttachmentElision,
  type ChatItem,
  type DiffHunk,
  type ItemUsage,
  type TodoEntry,
  type TodoStatus,
  type ToolFileView,
  type ToolResultView,
} from '@sessionplane/protocol';

import type { RawAssistantLine, RawContentBlock, RawToolUseResult } from './raw.js';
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
  /**
   * ISO time of the sidecar's first record, from the loader that read it. A
   * tail-bounded read drops the beginning of the conversation, so the items
   * alone would date the subagent's start to whenever the surviving window
   * happens to open; this is the real one.
   */
  startedAt?: string;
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
  /** Per-image ceiling on inlined base64. Defaults to MAX_INLINE_IMAGE_BASE64. */
  maxInlineImageBase64?: number;
  /** Whole-chain ceiling on inlined base64. Defaults to MAX_CHAIN_IMAGE_BASE64. */
  maxChainImageBase64?: number;
}

const INLINE_RESULT_LIMIT = 20_000;

/**
 * Ceiling on one image's base64 payload, in base64 characters, which is what
 * the image costs on the RPC socket and again on the postMessage into the
 * webview. Over this the image reduces to a placeholder.
 *
 * A 1MB ceiling admits every user-attached image measured across the local
 * corpus (1278 transcripts, 50 such images in 17 of them, 16.5KB to 501.5KB of
 * base64, 208KB mean). It is there to stop one pathological paste dominating a
 * load, not to trim ordinary screenshots.
 */
export const MAX_INLINE_IMAGE_BASE64 = 1024 * 1024;

/**
 * Ceiling on inlined base64 in one message to the webview, matching the 4MB
 * bound batch 4 put on sidecar reads. The heaviest transcript in the corpus
 * carries 6 user images totalling 1804.6KB of base64 — the same unit this
 * budget counts in — so nothing real hits this today; a session of twenty
 * screenshots would, and past the line they become placeholders rather than
 * quietly adding megabytes to a single postMessage.
 *
 * The budget is per message, not per reducer: a snapshot spends one budget
 * across every record it reduces, and each record fed afterwards (the live
 * tail, whose items go out as their own chat.append) spends a fresh one. A
 * backward page likewise gets its own, since each page is its own message.
 * Reading `items` is what ends the snapshot — see ChainReducer.
 */
export const MAX_CHAIN_IMAGE_BASE64 = 4 * 1024 * 1024;

/** Base64 characters per group, and the raw bytes each group encodes. */
const BASE64_GROUP_CHARS = 4;
const BASE64_GROUP_BYTES = 3;

/** Decoded size of a base64 payload, discounting any '=' padding. */
function base64ByteLength(data: string): number {
  let padding = 0;
  for (let i = data.length - 1; i >= 0 && data[i] === '='; i -= 1) padding += 1;
  return Math.max(
    Math.floor((data.length / BASE64_GROUP_CHARS) * BASE64_GROUP_BYTES) - padding,
    0,
  );
}

/**
 * Spends one message's inline-image allowance. `admit` returns undefined when
 * the payload may be carried, or the reason it may not. `reset` starts the
 * next message with the full allowance again.
 */
class InlineImageBudget {
  private remaining: number;

  constructor(
    private readonly perImage: number,
    private readonly total: number,
  ) {
    this.remaining = total;
  }

  reset(): void {
    this.remaining = this.total;
  }

  admit(base64Length: number): ChatAttachmentElision | undefined {
    if (base64Length > this.perImage) return 'too-large';
    if (base64Length > this.remaining) return 'over-budget';
    this.remaining -= base64Length;
    return undefined;
  }
}

export interface FeedResult {
  /** Items appended to the conversation by this record. */
  appended: ChatItem[];
  /** Previously-emitted items mutated by this record (e.g. tool results). */
  updated: ChatItem[];
}

/**
 * Stateful reducer: feed records one at a time (cold chain walk or live tail)
 * and receive appended/updated items suitable for chat.append / chat.replace.
 *
 * The inline-image budget is scoped to one message to the webview rather than
 * to the reducer's lifetime. A reducer starts in its snapshot build, where
 * every record fed shares one budget because every item produced goes out in
 * one snapshot message. Reading `items` is what hands that snapshot over and
 * so ends the build; each record fed afterwards is a live-tail record whose
 * items are appended on their own, and each one starts with a full budget.
 * Without that, a long subscription spends a single budget over its whole life
 * and elides every image past the first few megabytes, blaming "this load".
 */
export class ChainReducer {
  private readonly built: ChatItem[] = [];
  private readonly toolItems = new Map<string, Extract<ChatItem, { kind: 'tool' }>>();
  private readonly subagentItems = new Map<string, Extract<ChatItem, { kind: 'subagent' }>>();
  private readonly imageBudget: InlineImageBudget;
  /** False until the snapshot has been handed to a caller. */
  private snapshotTaken = false;

  constructor(private readonly options: ReduceOptions = {}) {
    this.imageBudget = new InlineImageBudget(
      options.maxInlineImageBase64 ?? MAX_INLINE_IMAGE_BASE64,
      options.maxChainImageBase64 ?? MAX_CHAIN_IMAGE_BASE64,
    );
  }

  /**
   * The conversation reduced so far.
   *
   * Reading it ends the snapshot build: what it returns is what a caller sends
   * as one message, so the records fed after it belong to later messages and
   * get their own inline-image budget.
   */
  get items(): ChatItem[] {
    this.endSnapshot();
    return this.built;
  }

  /**
   * Declare the snapshot handed over, so the next record fed starts a fresh
   * inline-image budget. Reading `items` does this; a caller that emits the
   * snapshot some other way can say so directly.
   */
  endSnapshot(): void {
    this.snapshotTaken = true;
  }

  feed(record: RecordLine): FeedResult {
    // Past the snapshot, each record's items are their own message, so each
    // gets the whole per-message allowance rather than the remains of one.
    if (this.snapshotTaken) this.imageBudget.reset();
    const before = this.built.length;
    const updated: ChatItem[] = [];
    switch (record.kind) {
      case 'assistant':
        reduceAssistant(record, this.built, this.toolItems, this.subagentItems, this.options);
        break;
      case 'user':
        reduceUser(
          record,
          this.built,
          this.toolItems,
          this.subagentItems,
          updated,
          this.imageBudget,
          this.options.idNamespace,
        );
        break;
      case 'system':
        reduceSystem(record, this.built, this.options.idNamespace);
        break;
      case 'attachment':
      case 'progress':
        // Injected context and hook progress: hidden from the conversation view.
        break;
    }
    return { appended: this.built.slice(before), updated };
  }

  /**
   * Attach or refresh a subagent conversation after the fold has already run.
   *
   * A sidecar can appear or grow at any time, and the fold decides once — from
   * whatever `options.subagents` held when the Agent tool_use came through —
   * whether the call renders as a subagent or as a plain tool row. This is the
   * upgrade path for everything that arrives afterwards. Returns the items the
   * caller should re-emit as replacements, empty when nothing rendered changes.
   */
  attachSubagent(toolUseId: string, source: SubagentSource): ChatItem[] {
    const subagents = this.options.subagents ?? new Map<string, SubagentSource>();
    // reduceAssistant reads options.subagents, so a map minted here has to be
    // the one it sees on the next record fed.
    this.options.subagents = subagents;
    subagents.set(toolUseId, source);

    const existing = this.subagentItems.get(toolUseId);
    if (existing) {
      existing.items = source.items;
      existing.summary = summarizeChain(source.items, { startedAt: source.startedAt });
      if (source.agentId !== undefined) existing.agentId = source.agentId;
      if (source.model !== undefined) existing.model = source.model;
      if (source.agentType.length > 0) existing.agentType = source.agentType;
      if (source.description.length > 0) existing.description = source.description;
      return [existing];
    }

    const tool = this.toolItems.get(toolUseId);
    if (tool) {
      const index = this.built.indexOf(tool);
      if (index < 0) return [];
      // The built array holds references, and ChatItem is a discriminated
      // union: the row is replaced with a fresh object rather than having its
      // kind rewritten in place.
      const item: Extract<ChatItem, { kind: 'subagent' }> = {
        kind: 'subagent',
        id: tool.id,
        agentType: source.agentType,
        description: source.description,
        status: tool.status,
        items: source.items,
        summary: summarizeChain(source.items, { startedAt: source.startedAt }),
      };
      if (source.agentId !== undefined) item.agentId = source.agentId;
      if (source.model !== undefined) item.model = source.model;
      if (tool.timestamp !== undefined) item.timestamp = tool.timestamp;
      // The row being replaced was reduced from an assistant response, and the
      // parent chain's token count is taken off these items. Dropping the cost
      // here would make a turn get cheaper the moment its subagent's sidecar
      // arrived and the tool row became a lane.
      if (tool.usage !== undefined) item.usage = tool.usage;
      this.built[index] = item;
      this.toolItems.delete(toolUseId);
      this.subagentItems.set(toolUseId, item);
      return [item];
    }

    // The sidecar beat its tool_use record to disk; the ordinary fold path
    // picks the source up from the map when that record arrives.
    return [];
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
  // One cost for the whole record, carried by every item reduced from it. The
  // response id rides along so the several records of a single response are
  // counted once between them rather than once each.
  const usage = usageOf(line);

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
        if (text.length > 0) {
          items.push(withUsage(withTimestamp({ kind: 'thinking', id, text }, timestamp), usage));
        }
        break;
      }
      case 'text': {
        const text = typeof block.text === 'string' ? block.text : '';
        if (text.length > 0) {
          const item: Extract<ChatItem, { kind: 'assistant-text' }> = { kind: 'assistant-text', id, text };
          if (typeof model === 'string') item.model = model;
          items.push(withUsage(withTimestamp(item, timestamp), usage));
        }
        break;
      }
      case 'tool_use': {
        const toolUseId = typeof block.id === 'string' ? block.id : id;
        const name = typeof block.name === 'string' ? block.name : 'unknown-tool';
        if (name === TODO_WRITE_TOOL) {
          const entries = parseTodoEntries(block.input);
          // A call whose input does not parse falls through to the generic
          // tool item rather than vanishing: whatever the substrate sent is
          // then still readable as raw JSON in the transcript.
          if (entries !== undefined) {
            // A call that clears the checklist is emitted too, empty. Dropping
            // it would leave the revision before it as the newest item in the
            // chain, so the view would go on presenting a list the substrate
            // has thrown away as the current plan. The card draws a cleared
            // list as one line rather than as an empty box.
            items.push(
              withUsage(withTimestamp({ kind: 'todo', id: toolUseId, entries }, timestamp), usage),
            );
            break;
          }
        }
        const subagent = options.subagents?.get(toolUseId);
        if (subagent !== undefined) {
          const item: Extract<ChatItem, { kind: 'subagent' }> = {
            kind: 'subagent',
            id: toolUseId,
            agentType: subagent.agentType,
            description: subagent.description,
            status: 'pending',
            items: subagent.items,
            summary: summarizeChain(subagent.items, { startedAt: subagent.startedAt }),
          };
          if (subagent.agentId !== undefined) item.agentId = subagent.agentId;
          if (subagent.model !== undefined) item.model = subagent.model;
          items.push(withUsage(withTimestamp(item, timestamp), usage));
          subagentItems.set(toolUseId, item);
        } else {
          const item: Extract<ChatItem, { kind: 'tool' }> = {
            kind: 'tool',
            id: toolUseId,
            name,
            input: block.input,
            status: 'pending',
          };
          items.push(withUsage(withTimestamp(item, timestamp), usage));
          toolItems.set(toolUseId, item);
        }
        break;
      }
      default:
        // Unknown block types: skipped. Attachments are a user-turn shape —
        // no assistant record in the corpus carries an image or a document
        // block — so they are handled in reduceUser, not here.
        break;
    }
  }
}

const TODO_STATUSES: readonly TodoStatus[] = ['pending', 'in_progress', 'completed'];

/**
 * The checklist carried by a TodoWrite call, or undefined when the input is
 * not one.
 *
 * All-or-nothing on purpose: a single unreadable entry rejects the whole call
 * rather than dropping that entry, because a card is a count as much as a list
 * and "3 of 9 done" over a list the tool wrote with ten items is a wrong
 * number stated confidently. Rejecting instead falls back to the raw tool row,
 * where every entry is still legible.
 */
export function parseTodoEntries(input: unknown): TodoEntry[] | undefined {
  if (typeof input !== 'object' || input === null) return undefined;
  const todos = (input as { todos?: unknown }).todos;
  if (!Array.isArray(todos)) return undefined;

  const entries: TodoEntry[] = [];
  for (const raw of todos) {
    if (typeof raw !== 'object' || raw === null) return undefined;
    const { content, status, activeForm } = raw as {
      content?: unknown;
      status?: unknown;
      activeForm?: unknown;
    };
    if (typeof content !== 'string' || content.length === 0) return undefined;
    if (typeof status !== 'string' || !TODO_STATUSES.includes(status as TodoStatus)) {
      return undefined;
    }
    const entry: TodoEntry = { content, status: status as TodoStatus };
    if (typeof activeForm === 'string' && activeForm.length > 0) entry.activeForm = activeForm;
    entries.push(entry);
  }
  return entries;
}

function reduceUser(
  record: Extract<RecordLine, { kind: 'user' }>,
  items: ChatItem[],
  toolItems: Map<string, Extract<ChatItem, { kind: 'tool' }>>,
  subagentItems: Map<string, Extract<ChatItem, { kind: 'subagent' }>>,
  updated: ChatItem[] = [],
  imageBudget: InlineImageBudget = new InlineImageBudget(
    MAX_INLINE_IMAGE_BASE64,
    MAX_CHAIN_IMAGE_BASE64,
  ),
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

  // CC's own injections — slash-command caveats, skill preambles, hook
  // feedback, image dimension notes — arrive as user records carrying
  // isMeta. Nobody typed them, so they produce no user message; store.ts
  // excludes the same family from its turn count (isUserTurn).
  const isMeta = line.isMeta === true;

  if (typeof content === 'string') {
    if (isMeta) return;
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
  const attachments: ChatAttachment[] = [];
  for (const block of content) {
    if (block.type === 'image' || block.type === 'document') {
      // Nothing on a meta record is rendered, so an attachment on one must not
      // spend the message's inline-image allowance and elide a real image later.
      if (isMeta) continue;
      const attachment = attachmentFor(block, imageBudget);
      if (attachment !== undefined) attachments.push(attachment);
    } else if (block.type === 'tool_result') {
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
  // A meta record's blocks are still walked above, so a tool_result riding on
  // one resolves its call as usual; only the message bubble is withheld.
  if (isMeta) return;
  // An attached screenshot is often sent with no prose at all, so attachments
  // alone are enough to emit the turn.
  if (textParts.length > 0 || attachments.length > 0) {
    const item: Extract<ChatItem, { kind: 'user' }> = {
      kind: 'user',
      id: idFor(line.uuid, items, idNamespace),
      text: textParts.join('\n'),
    };
    if (attachments.length > 0) item.attachments = attachments;
    items.push(withTimestamp(item, timestamp));
  }
}

/**
 * One image or document content block as an attachment on the user's turn.
 *
 * Only base64 sources are recognized, which is every image and document block
 * in the local corpus; anything else (a URL image, a file-id source) has no
 * bytes here to render and is dropped rather than shown as an empty box.
 *
 * Document bytes are never carried: the panel has no PDF renderer, so the
 * payload would cross two message boundaries only to be thrown away. What the
 * user gets is a row saying a PDF of that size was attached, which at least
 * does not make the file vanish from their own transcript.
 *
 * Bytes are inlined only for the image formats the send path whitelists, so
 * the reducer trusts a transcript's declared media type no further than the
 * daemon trusts a client's. An image of any other type keeps its row and its
 * size and loses its payload, rather than reaching the view as a data: URI
 * built from a string nothing checked.
 */
function attachmentFor(
  block: RawContentBlock,
  imageBudget: InlineImageBudget,
): ChatAttachment | undefined {
  const source = block.source;
  if (typeof source !== 'object' || source === null) return undefined;
  const { type, media_type: mediaType, data } = source;
  if (type !== 'base64' || typeof mediaType !== 'string' || typeof data !== 'string') {
    return undefined;
  }
  const byteSize = base64ByteLength(data);
  if (block.type === 'document') {
    return { kind: 'document', mediaType, byteSize, elided: 'no-inline-view' };
  }
  if (!isImageMediaType(mediaType)) {
    return { kind: 'image', mediaType, byteSize, elided: 'no-inline-view' };
  }
  const elided = imageBudget.admit(data.length);
  if (elided !== undefined) return { kind: 'image', mediaType, byteSize, elided };
  return { kind: 'image', mediaType, byteSize, data };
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
    if (rich.type === 'create') file.changeKind = 'add';
    if (typeof rich.filePath === 'string') file.filePath = rich.filePath;
    if (Array.isArray(rich.structuredPatch)) {
      file.structuredPatch = rich.structuredPatch.filter(isDiffHunk);
    }
    if (file.filePath !== undefined || (file.structuredPatch?.length ?? 0) > 0) {
      if (isError) result.text = truncate(renderResultContent(block.content));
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

/**
 * What the API response behind an assistant record cost, for the items reduced
 * from it (B46).
 *
 * Every record of one response repeats the same usage figures, so the response
 * id rides along and `chainTokens` counts each response once. Records the
 * substrate did not bill for carry no usage worth reporting: an API error is
 * not a response, and a `<synthetic>` message is one the CLI wrote itself.
 */
function usageOf(line: RawAssistantLine): ItemUsage | undefined {
  if (line.isApiErrorMessage === true) return undefined;
  const message = line.message;
  if (message?.model === '<synthetic>') return undefined;
  const usage = message?.usage;
  if (usage === undefined) return undefined;
  // Kept apart because chainTokens combines them differently: the context is a
  // level each response restates, the output is a quantity each response adds.
  const contextTokens =
    (usage.input_tokens ?? 0) +
    (usage.cache_read_input_tokens ?? 0) +
    (usage.cache_creation_input_tokens ?? 0);
  const outputTokens = usage.output_tokens ?? 0;
  if (contextTokens + outputTokens <= 0) return undefined;
  // The message id is the response. A record without one is its own response
  // as far as this can tell, so its uuid stands in and it counts once.
  const responseId =
    typeof message?.id === 'string' && message.id.length > 0 ? message.id : line.uuid;
  if (typeof responseId !== 'string' || responseId.length === 0) return undefined;
  return { responseId, contextTokens, outputTokens };
}

/** Attaches the response's cost to an item reduced from it. */
function withUsage<T extends ChatItem>(item: T, usage: ItemUsage | undefined): T {
  if (usage !== undefined) (item as { usage?: ItemUsage }).usage = usage;
  return item;
}
