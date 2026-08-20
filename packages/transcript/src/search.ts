// Search primitives over parsed transcript records. Pure and I/O-free: the
// daemon owns file enumeration, caching and stat validation, and calls in here
// for "what text does this record contribute", "does it match", "what does the
// snippet look like" and "how highly does it rank".
//
// Search runs on parsed records rather than raw bytes because the store is full
// of text nobody wrote: `attachment` records echo the whole tool roster, and
// `progress` records replay a subagent's stream. Grepping the file finds those;
// classifying blocks does not. See `_memory/knowledgeBase/reference/claude-store-facts.md`.

import type { ParsedLine } from './parser.js';
import type { RawContentBlock, RawMessage } from './raw.js';

/** Where a piece of searchable text came from. Drives weighting and UI labels. */
export type SearchField = 'title' | 'user' | 'assistant' | 'thinking' | 'tool_input' | 'tool_output';

/** One searchable chunk of a record, already stripped of injected wrappers. */
export interface SearchableText {
  field: SearchField;
  text: string;
}

/**
 * Relative weight per field. A term in a session title says far more about
 * what the session was about than the same term buried in a tool's stdout.
 */
export const FIELD_WEIGHTS: Readonly<Record<SearchField, number>> = {
  title: 5,
  user: 3,
  assistant: 2,
  thinking: 1,
  tool_input: 1,
  tool_output: 0.5,
};

/**
 * Fields searched unless a caller asks for more. Tool outputs are most of the
 * bytes and most of the noise, so they stay off until someone turns them on.
 */
export const DEFAULT_SEARCH_FIELDS: readonly SearchField[] = [
  'title',
  'user',
  'assistant',
  'thinking',
  'tool_input',
];

/** Target snippet length in characters — enough context to recognize a hit. */
export const SNIPPET_WIDTH = 200;

/**
 * How far the snippet window may slide to start and end on whitespace instead
 * of mid-word. Beyond this the cut is taken as-is; a ragged edge beats a
 * snippet that wandered away from the match.
 */
export const SNIPPET_BOUNDARY_SLACK = 24;

/** Half-life of the recency term, in milliseconds. */
export const RECENCY_HALF_LIFE_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Recency multiplier for a record with no usable timestamp. Neither penalizing
 * nor rewarding it: the missing field says nothing about the record's age.
 */
export const RECENCY_UNKNOWN_FACTOR = 1;

/** Largest multiplier the proximity term can contribute. */
export const PROXIMITY_MAX_BONUS = 0.5;

/**
 * Character span at which terms count as unrelated. Terms landing inside one
 * sentence earn the full bonus; terms a paragraph apart earn none.
 */
export const PROXIMITY_WINDOW = 200;

/** Depth limit when walking a tool's input or result for string values. */
export const MAX_VALUE_DEPTH = 8;

/**
 * Wrappers Claude Code writes into user records without anyone typing them:
 * the slash-command caveat and captured stdout, hook feedback, injected
 * reminders. Their text is machine-written, and searching it produces hits on
 * words the person never used. Tags are stripped along with their contents.
 */
export const REJECTED_USER_WRAPPERS: readonly string[] = [
  'system-reminder',
  'command-name',
  'local-command-caveat',
  'local-command-stdout',
  'local-command-stderr',
  'bash-input',
  'bash-stdout',
  'bash-stderr',
  'task-notification',
  'user-prompt-submit-hook',
];

/**
 * Wrappers whose contents are user intent even though the person did not type
 * the angle brackets: the slash command's own message and the arguments the
 * person typed after it. The tags come off and the text inside stays, so a
 * command-driven session is still findable by what was asked of it.
 */
export const KEPT_USER_WRAPPERS: readonly string[] = ['command-message', 'command-args'];

/**
 * Keys whose value is a discriminator rather than content. `type` names the
 * shape of the object it sits on — "text", "tool_result", "image" — so
 * collecting it would make every tool result in the corpus match "text".
 */
const STRUCTURAL_VALUE_KEYS: ReadonlySet<string> = new Set(['type']);

/** Block types that are binary payloads, never text worth searching. */
const MEDIA_BLOCK_TYPES: ReadonlySet<string> = new Set(['image', 'document']);

/**
 * True when this object is a media payload — an image or document block, or
 * the base64 `source` inside one. Its `data` is a megabyte of base64 that can
 * match any query by accident, so the whole object is skipped rather than
 * having its keys filtered one at a time.
 */
function isMediaObject(value: Record<string, unknown>): boolean {
  const type = value['type'];
  if (typeof type === 'string' && MEDIA_BLOCK_TYPES.has(type)) return true;
  return typeof value['media_type'] === 'string';
}

/**
 * Collect the string and number values out of a parsed JSON value, never its
 * keys. Searching keys would make every Edit tool call match "file_path"; it is
 * the values — the command, the path, the replacement text — that answer
 * "which session touched foo.ts".
 */
function collectValues(value: unknown, out: string[], depth = 0): void {
  if (depth > MAX_VALUE_DEPTH) return;
  if (typeof value === 'string') {
    if (value.length > 0) out.push(value);
    return;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    out.push(String(value));
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectValues(item, out, depth + 1);
    return;
  }
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    if (isMediaObject(record)) return;
    for (const key of Object.keys(record)) {
      if (STRUCTURAL_VALUE_KEYS.has(key)) continue;
      collectValues(record[key], out, depth + 1);
    }
  }
}

/** Values of a tool input or result, joined into one searchable chunk. */
function stringifyValues(value: unknown): string {
  const parts: string[] = [];
  collectValues(value, parts);
  return parts.join('\n');
}

/** Locate `<tag>` / `</tag>` pairs and rewrite the text around them. */
function stripWrappers(text: string): string {
  let result = text;
  for (const tag of REJECTED_USER_WRAPPERS) {
    result = removeTagged(result, tag);
  }
  for (const tag of KEPT_USER_WRAPPERS) {
    result = unwrapTagged(result, tag);
  }
  return result.trim();
}

/** Drop every `<tag>…</tag>` region, and an unterminated one through the end. */
function removeTagged(text: string, tag: string): string {
  const open = `<${tag}>`;
  const close = `</${tag}>`;
  let result = '';
  let cursor = 0;
  for (;;) {
    const start = text.indexOf(open, cursor);
    if (start === -1) break;
    result += text.slice(cursor, start);
    const end = text.indexOf(close, start + open.length);
    if (end === -1) return result.trim();
    cursor = end + close.length;
  }
  return result + text.slice(cursor);
}

/** Remove `<tag>` and `</tag>` but keep what sits between them. */
function unwrapTagged(text: string, tag: string): string {
  return text.split(`<${tag}>`).join('').split(`</${tag}>`).join('');
}

/** Text of a user record's string or block content, wrappers removed. */
function userText(text: string): string {
  return stripWrappers(text);
}

function pushText(out: SearchableText[], field: SearchField, text: string): void {
  const trimmed = text.trim();
  if (trimmed.length === 0) return;
  if (out.some((entry) => entry.field === field && entry.text === trimmed)) return;
  out.push({ field, text: trimmed });
}

/** Blocks of a message, or an empty list when the content is a bare string. */
function contentBlocks(message: RawMessage | undefined): RawContentBlock[] {
  const content = message?.content;
  return Array.isArray(content) ? content : [];
}

/** Text carried by a tool_result block: a string, or the text blocks inside it. */
function toolResultText(block: RawContentBlock): string {
  const content = block.content;
  if (typeof content === 'string') return content;
  return stringifyValues(content);
}

function extractAssistant(out: SearchableText[], message: RawMessage | undefined): void {
  const content = message?.content;
  if (typeof content === 'string') {
    pushText(out, 'assistant', content);
    return;
  }
  for (const block of contentBlocks(message)) {
    switch (block.type) {
      case 'text':
        if (typeof block.text === 'string') pushText(out, 'assistant', block.text);
        break;
      case 'thinking':
        if (typeof block.thinking === 'string') pushText(out, 'thinking', block.thinking);
        break;
      case 'tool_use':
        pushText(out, 'tool_input', stringifyValues(block.input));
        break;
      default:
        // image, document, and anything unrecognized carry no searchable text.
        break;
    }
  }
}

/**
 * Text a record contributes to the search corpus, already classified and
 * cleaned. A record that contributes nothing — a `progress` stream, an
 * `attachment` roster echo, a file-history marker, a meta record CC injected —
 * returns an empty list, which is what keeps those out of results entirely.
 */
export function extractSearchableText(line: ParsedLine): SearchableText[] {
  const out: SearchableText[] = [];

  switch (line.kind) {
    case 'marker': {
      // Only the title markers carry prose. file-history-*, mode and the rest
      // are bookkeeping, and `last-prompt` is a pointer, not text.
      const marker = line.line;
      if (marker.type === 'custom-title' && typeof marker.customTitle === 'string') {
        pushText(out, 'title', marker.customTitle);
      } else if (marker.type === 'ai-title' && typeof marker.aiTitle === 'string') {
        pushText(out, 'title', marker.aiTitle);
      } else if (marker.type === 'summary' && typeof marker.summary === 'string') {
        pushText(out, 'title', marker.summary);
      }
      return out;
    }

    case 'assistant': {
      extractAssistant(out, line.line.message);
      return out;
    }

    case 'user': {
      const record = line.line;
      // isMeta is CC's own flag for records it wrote rather than the person:
      // command caveats, skill preambles, hook feedback. Nobody typed them.
      if (record.isMeta === true) return out;

      const content = record.message?.content;
      if (typeof content === 'string') {
        // A compaction summary rides in a user record but is model-written
        // prose about the conversation, so it weighs as assistant text rather
        // than as something the person said.
        pushText(out, record.isCompactSummary === true ? 'assistant' : 'user', userText(content));
      } else {
        for (const block of contentBlocks(record.message)) {
          if (block.type === 'text' && typeof block.text === 'string') {
            pushText(out, 'user', userText(block.text));
          } else if (block.type === 'tool_result') {
            pushText(out, 'tool_output', toolResultText(block));
          }
          // image and document blocks are base64 payloads; nothing to search.
        }
      }

      if (typeof record.toolUseResult === 'string') {
        pushText(out, 'tool_output', record.toolUseResult);
      } else if (record.toolUseResult !== undefined) {
        pushText(out, 'tool_output', stringifyValues(record.toolUseResult));
      }
      return out;
    }

    case 'attachment':
    case 'progress':
    case 'system':
    case 'unknown':
    case 'malformed':
      // attachment and progress records are rejected by design; system records
      // hold CC's own local-command echoes; unknown and malformed lines have no
      // trustworthy field structure to classify.
      return out;

    default:
      return out;
  }
}

/**
 * Split a query into terms. Case-insensitive literal matching, whitespace
 * separated, AND-ed within one record. No regex, no fuzzy matching.
 */
export function parseQuery(query: string): string[] {
  return foldCase(query)
    .split(/\s+/)
    .filter((term) => term.length > 0);
}

/** One occurrence of one term inside a chunk of text. */
export interface TermRange {
  /** Index of the term within the parsed query. */
  term: number;
  start: number;
  length: number;
}

/** A record's match: which chunk it landed in, and where. */
export interface RecordMatch {
  field: SearchField;
  /** The full text of the matched chunk, verbatim from the transcript. */
  text: string;
  /** Every occurrence of every matched term inside `text`, in order. */
  ranges: TermRange[];
}

export interface MatchOptions {
  /** Fields to search. Defaults to {@link DEFAULT_SEARCH_FIELDS}. */
  fields?: readonly SearchField[];
}

/**
 * Lowercase a string without changing its length, so an offset into the result
 * is also an offset into the original. `String.toLowerCase` is not
 * length-preserving — Turkish `İ` lowercases to two code units — and a single
 * such character would shift every reported range and snippet after it off the
 * text it is supposed to point at. Characters whose lowercase is not a single
 * code unit are left as they are; a lowercase query term does not match them
 * either way.
 */
function foldCase(text: string): string {
  let out = '';
  for (const char of text) {
    const lowered = char.toLowerCase();
    out += lowered.length === char.length ? lowered : char;
  }
  return out;
}

function findOccurrences(haystack: string, needle: string, term: number): TermRange[] {
  const ranges: TermRange[] = [];
  let cursor = 0;
  for (;;) {
    const at = haystack.indexOf(needle, cursor);
    if (at === -1) return ranges;
    ranges.push({ term, start: at, length: needle.length });
    cursor = at + needle.length;
  }
}

/**
 * Match one record's extracted text against query terms.
 *
 * Terms are AND-ed across the whole record — a query of "search snippet" hits a
 * record that says "search" in its prompt and "snippet" in a tool call — but a
 * hit reports one field, so the reported chunk is the one covering the most
 * terms, breaking ties on field weight. Returns undefined when the record does
 * not satisfy every term.
 */
export function matchRecord(
  texts: readonly SearchableText[],
  terms: readonly string[],
  options: MatchOptions = {},
): RecordMatch | undefined {
  if (terms.length === 0) return undefined;
  const allowed = new Set(options.fields ?? DEFAULT_SEARCH_FIELDS);

  const covered = new Set<number>();
  let best: RecordMatch | undefined;
  let bestTermCount = 0;

  for (const entry of texts) {
    if (!allowed.has(entry.field)) continue;
    const haystack = foldCase(entry.text);
    const ranges: TermRange[] = [];
    const seen = new Set<number>();
    for (let i = 0; i < terms.length; i++) {
      const term = terms[i];
      if (term === undefined) continue;
      const found = findOccurrences(haystack, term, i);
      if (found.length === 0) continue;
      seen.add(i);
      covered.add(i);
      ranges.push(...found);
    }
    if (ranges.length === 0) continue;
    ranges.sort((a, b) => a.start - b.start);

    const weight = FIELD_WEIGHTS[entry.field];
    const bestWeight = best === undefined ? -1 : FIELD_WEIGHTS[best.field];
    if (seen.size > bestTermCount || (seen.size === bestTermCount && weight > bestWeight)) {
      best = { field: entry.field, text: entry.text, ranges };
      bestTermCount = seen.size;
    }
  }

  if (covered.size < terms.length) return undefined;
  return best;
}

export interface Snippet {
  /** Verbatim substring of the matched text. Never synthesized or reworded. */
  text: string;
  /** Match offsets within `text`, as `[start, length]` pairs. */
  ranges: [start: number, length: number][];
  /** True when text was dropped before/after the snippet, so callers can mark it. */
  truncatedStart: boolean;
  truncatedEnd: boolean;
}

/**
 * Cut roughly {@link SNIPPET_WIDTH} characters of verbatim text around the
 * matches and translate the match offsets into that window.
 *
 * Ranges may arrive in any order; the window is centred on the earliest match
 * and stretched to cover as many later matches as fit. Nothing is inserted
 * into the text — no ellipsis, no
 * padding — because an inserted character would shift every offset after it;
 * `truncatedStart`/`truncatedEnd` tell the caller where to draw one instead.
 */
export function buildSnippet(
  text: string,
  ranges: readonly TermRange[],
  width: number = SNIPPET_WIDTH,
): Snippet {
  const ordered = [...ranges].sort((a, b) => a.start - b.start);
  if (ordered.length === 0) {
    const head = text.slice(0, width);
    return {
      text: head,
      ranges: [],
      truncatedStart: false,
      truncatedEnd: head.length < text.length,
    };
  }

  const first = ordered[0]!;
  let last = first;
  for (const range of ordered) {
    // Stretch over later matches only while they still fit in the window.
    if (range.start + range.length - first.start <= width) last = range;
  }
  const span = last.start + last.length - first.start;
  const padding = Math.max(0, Math.floor((width - span) / 2));

  let start = Math.max(0, first.start - padding);
  let end = Math.min(text.length, start + Math.max(width, span));
  start = Math.max(0, Math.min(start, end - Math.max(width, span)));

  start = snapForwardToBoundary(text, start, first.start);
  end = snapBackwardToBoundary(text, end, last.start + last.length);

  const window = text.slice(start, end);
  const shifted: [number, number][] = [];
  for (const range of ordered) {
    if (range.start < start || range.start + range.length > end) continue;
    shifted.push([range.start - start, range.length]);
  }
  return {
    text: window,
    ranges: shifted,
    truncatedStart: start > 0,
    truncatedEnd: end < text.length,
  };
}

/** Move `start` forward to just after whitespace, without passing `limit`. */
function snapForwardToBoundary(text: string, start: number, limit: number): number {
  if (start === 0) return 0;
  const stop = Math.min(limit, start + SNIPPET_BOUNDARY_SLACK);
  for (let i = start; i < stop; i++) {
    if (/\s/.test(text[i] ?? '')) return i + 1;
  }
  return start;
}

/** Move `end` back to whitespace, without cutting into the last match. */
function snapBackwardToBoundary(text: string, end: number, limit: number): number {
  if (end >= text.length) return text.length;
  const stop = Math.max(limit, end - SNIPPET_BOUNDARY_SLACK);
  for (let i = end; i > stop; i--) {
    if (/\s/.test(text[i] ?? '')) return i;
  }
  return end;
}

/**
 * Multiplier for how old a record is: 1 for now, 0.5 at one half-life, and so
 * on. A record timestamped in the future is treated as current rather than
 * boosted, because a clock skew is not relevance.
 */
export function recencyDecay(timestamp: string | number | undefined, now: number): number {
  if (timestamp === undefined) return RECENCY_UNKNOWN_FACTOR;
  const at = typeof timestamp === 'number' ? timestamp : Date.parse(timestamp);
  if (!Number.isFinite(at)) return RECENCY_UNKNOWN_FACTOR;
  const ageMs = Math.max(0, now - at);
  return Math.pow(0.5, ageMs / RECENCY_HALF_LIFE_MS);
}

/**
 * Multiplier for how tightly the distinct terms sit together. Terms in one
 * phrase are far likelier to be the thing being looked for than the same terms
 * a page apart, so the tightest window covering every matched term sets the
 * bonus. A single-term query gets no bonus and no penalty.
 */
export function termProximityBonus(ranges: readonly TermRange[], termCount: number): number {
  if (termCount < 2 || ranges.length === 0) return 1;
  const distinct = new Set(ranges.map((range) => range.term));
  if (distinct.size < termCount) return 1;

  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  let bestSpan = Number.POSITIVE_INFINITY;
  const counts = new Map<number, number>();
  let left = 0;
  for (let right = 0; right < sorted.length; right++) {
    const entering = sorted[right]!;
    counts.set(entering.term, (counts.get(entering.term) ?? 0) + 1);
    while (counts.size === distinct.size) {
      const leaving = sorted[left]!;
      const span = entering.start + entering.length - leaving.start;
      if (span < bestSpan) bestSpan = span;
      const remaining = (counts.get(leaving.term) ?? 0) - 1;
      if (remaining === 0) counts.delete(leaving.term);
      else counts.set(leaving.term, remaining);
      left++;
    }
  }
  if (!Number.isFinite(bestSpan)) return 1;
  const closeness = 1 - Math.min(1, bestSpan / PROXIMITY_WINDOW);
  return 1 + PROXIMITY_MAX_BONUS * closeness;
}

export interface ScoreInput {
  field: SearchField;
  ranges: readonly TermRange[];
  termCount: number;
  /** Record timestamp, or the session mtime when the record carries none. */
  timestamp?: string | number | undefined;
  /** Reference time for the recency term. */
  now: number;
}

/**
 * fieldWeight x recencyDecay x termProximityBonus — deterministic, and every
 * factor is explainable to whoever asks why a hit ranked where it did.
 */
export function scoreMatch(input: ScoreInput): number {
  return (
    FIELD_WEIGHTS[input.field] *
    recencyDecay(input.timestamp, input.now) *
    termProximityBonus(input.ranges, input.termCount)
  );
}
