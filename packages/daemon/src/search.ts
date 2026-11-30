// Full-text search across the Claude Code transcript store.
//
// There is no persistent index, and that is a decision rather than an omission:
// a warm pure-Node scan of the whole store measured under a second, and an
// index over a directory another program owns has to be built, versioned and
// kept fresh forever. See `_memory/knowledgeBase/designs/transcript-search.md`.
//
// What stands in for an index is an in-memory extract cache: per transcript,
// the searchable text of each record, keyed on that file's `{size, mtimeMs}`.
// Every search stats every candidate file, so a file that changed since it was
// cached is re-read rather than answered from stale text. Staleness is not
// mitigated here; it is ruled out, down to the resolution of a stat — two
// writes of identical size within one millisecond would defeat it, and nothing
// short of that will.
//
// Three things keep a full scan affordable. A raw `Buffer.indexOf` pre-filter
// rejects a file before anything is parsed, so `JSON.parse` is paid only on
// files that could possibly match. Sessions are visited newest first and the
// scan stops at the hit cap, so the common search never reaches the old files.
// And the cache means the second search of a session pays no I/O at all.

import { readFile, stat } from 'node:fs/promises';

import {
  DEFAULT_SEARCH_FIELDS,
  extractSearchableText,
  buildSnippet,
  matchRecord,
  parseLine,
  parseQuery,
  scoreMatch,
  type ClaudeStore,
  type SearchableText,
  type SearchField,
  type SessionMeta,
} from '@sessionplane/transcript';

import type { SearchHit } from '@sessionplane/protocol';

/** Total hits returned when the caller names no cap. */
export const SEARCH_MAX_HITS = 200;

/** Hits kept per session when the caller names no cap. */
export const SEARCH_MAX_HITS_PER_SESSION = 5;

/**
 * The largest cap a caller may ask for. Above this a request stops being a
 * search and starts being a bulk export: early termination never fires, and
 * every hit stays resident until the reply is built. Refused rather than
 * quietly clamped, so nobody reads 200 hits as "all of them".
 */
export const SEARCH_MAX_HITS_LIMIT = 2_000;

/**
 * Resident budget for extracted text, in bytes. Extracts exclude tool outputs,
 * base64 payloads and progress records, so this holds a large multiple of its
 * own size in raw transcript. A file whose extract does not fit is searched
 * without being cached rather than evicting the rest of the cache for it.
 */
export const SEARCH_CACHE_BUDGET_BYTES = 256 * 1024 * 1024;

/**
 * How long one search may spend scanning before it answers with what it has.
 * The reply says `truncated`, so a caller is told it got a partial answer
 * rather than being left to assume it saw everything.
 */
export const SEARCH_TIME_BUDGET_MS = 5_000;

/** Per-doc cache overhead: two JS objects, a small array, a few pointers. */
const DOC_OVERHEAD_BYTES = 96;

const NEWLINE = 0x0a;
const ASCII_UPPER_A = 0x41;
const ASCII_UPPER_Z = 0x5a;
const ASCII_LOWER_A = 0x61;
const ASCII_LOWER_Z = 0x7a;
const ASCII_MAX = 0x7f;
const ASCII_SPACE = 0x20;
const ASCII_QUOTE = 0x22;
const ASCII_BACKSLASH = 0x5c;
const CASE_BIT = 0x20;

/** One record's contribution to the corpus, plus where it sits in the file. */
interface SearchDoc {
  uuid: string;
  timestamp: string | undefined;
  /** Byte offset just past this record's line — the paging cursor for it. */
  endOffset: number;
  texts: SearchableText[];
}

interface CacheEntry {
  size: number;
  mtimeMs: number;
  docs: SearchDoc[];
  bytes: number;
}

export interface SearchScope {
  projectPath?: string;
  sessionIds?: string[];
  /** ISO timestamp; sessions and records older than this are out of scope. */
  since?: string;
}

export interface SearchFieldToggles {
  toolOutputs?: boolean;
  thinking?: boolean;
  toolInputs?: boolean;
  subagents?: boolean;
}

export interface SearchParams {
  query: string;
  scope?: SearchScope;
  fields?: SearchFieldToggles;
  maxHits?: number;
  maxHitsPerSession?: number;
}

export interface SearchStats {
  filesScanned: number;
  filesTotal: number;
  elapsedMs: number;
  truncated: boolean;
}

export interface SearchResult {
  hits: SearchHit[];
  stats: SearchStats;
}

/** Thrown when a newer search on the same connection supersedes this one. */
export class SearchAbortedError extends Error {
  constructor(message = 'search superseded') {
    super(message);
    this.name = 'SearchAbortedError';
  }
}

/** Thrown for a request the service cannot answer as asked. */
export class SearchParamsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SearchParamsError';
  }
}

/** Lowercase an ASCII byte; leave every other byte alone. */
function foldByte(byte: number): number {
  return byte >= ASCII_UPPER_A && byte <= ASCII_UPPER_Z ? byte | CASE_BIT : byte;
}

/** Characters a finite number's `String` rendering can be built from. */
const NUMBER_RENDER_CHARS = '0123456789.eE+-';
const DIGITS = '0123456789';

/**
 * True when the term could be how `String` renders some number. The extractor
 * runs tool-input numbers through `String`, so a file holding `1e3` yields the
 * text `1000`, and the bytes `1000` are nowhere on disk. Values are joined on
 * newlines and a term holds no whitespace, so only a term made entirely of
 * number characters can land on a re-rendered number.
 */
function couldBeRenderedNumber(term: string): boolean {
  let hasDigit = false;
  for (const char of term) {
    if (!NUMBER_RENDER_CHARS.includes(char)) return false;
    if (DIGITS.includes(char)) hasDigit = true;
  }
  return hasDigit;
}

/**
 * True when a term, if present in a file's text, is written in that file with
 * its own bytes — so a byte search for it can be believed when it fails.
 *
 * The raw file is JSON, and JSON escapes what it stores: a term with an
 * interior quote is written `\"` on disk, a backslash `\\`, a control
 * character `\uXXXX`. Searching the raw bytes for the unescaped form would
 * miss all three. Non-ASCII is excluded for a different reason — byte-wise
 * case folding only works on ASCII, while `foldCase` in the primitives maps
 * the Kelvin sign onto ASCII `k`, and no ASCII byte on disk corresponds to
 * it. A term that could be a re-rendered number is excluded too, for the
 * reason {@link couldBeRenderedNumber} gives.
 */
function isPrefilterable(term: string): boolean {
  for (let i = 0; i < term.length; i++) {
    const code = term.charCodeAt(i);
    if (code < ASCII_SPACE || code > ASCII_MAX) return false;
    if (code === ASCII_QUOTE || code === ASCII_BACKSLASH) return false;
  }
  return !couldBeRenderedNumber(term);
}

/**
 * Case-insensitive byte search, anchored on the first byte so the common
 * no-match case costs one memchr pass rather than a comparison per position.
 * `term` is expected already lowercased and ASCII-only.
 */
function bufferHasFolded(buf: Buffer, term: string): boolean {
  const length = term.length;
  if (length === 0) return true;
  if (buf.length < length) return false;
  const lower = term.charCodeAt(0);
  const upper =
    lower >= ASCII_LOWER_A && lower <= ASCII_LOWER_Z ? lower & ~CASE_BIT : lower;
  const last = buf.length - length;

  let from = 0;
  while (from <= last) {
    const a = buf.indexOf(lower, from);
    const b = upper === lower ? -1 : buf.indexOf(upper, from);
    let at: number;
    if (a === -1) at = b;
    else if (b === -1) at = a;
    else at = Math.min(a, b);
    if (at === -1 || at > last) return false;

    let matched = true;
    for (let i = 1; i < length; i++) {
      if (foldByte(buf[at + i] as number) !== term.charCodeAt(i)) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
    from = at + 1;
  }
  return false;
}

/**
 * Byte sequences whose presence anywhere in a file makes a failed byte search
 * untrustworthy, because the text the file holds and the bytes on disk differ.
 *
 * A `\uXXXX` escape can encode any character, including a plain ASCII one, so
 * a file containing one may hold `foo` written as `f\u006fo`. `\/` is a legal
 * JSON escape for a slash that `JSON.stringify` never emits but another writer
 * may. U+212A KELVIN SIGN is the one non-ASCII code point whose
 * length-preserving lowercase is an ASCII character, so it is the one way a
 * file can satisfy an all-ASCII term without holding the term's ASCII bytes.
 */
const JSON_UNICODE_ESCAPE = Buffer.from('\\u');
const JSON_SLASH_ESCAPE = Buffer.from('\\/');
const FOLDS_TO_K = Buffer.from('\u212a', 'utf8');

/** The ASCII character the Kelvin sign folds onto. */
const FOLD_TARGET_K = 'k';
const JSON_ESCAPABLE_SLASH = '/';

/**
 * True when this file could hold `term` in a form a byte search for the term's
 * own bytes would not find. Consulted only after that byte search has already
 * failed, so its cost is paid on the files the pre-filter is about to reject —
 * and only there does the answer change anything.
 *
 * Measured on the real store (794 files, 779 MB): 135 files contain a `\u`
 * escape and 27 contain `\/`, so the great majority of rejections still stand
 * and the rest fall back to parsing, which is slower but right.
 */
function couldHideTerm(buf: Buffer, term: string): boolean {
  if (buf.indexOf(JSON_UNICODE_ESCAPE) !== -1) return true;
  if (term.includes(JSON_ESCAPABLE_SLASH) && buf.indexOf(JSON_SLASH_ESCAPE) !== -1) return true;
  if (term.includes(FOLD_TARGET_K) && buf.indexOf(FOLDS_TO_K) !== -1) return true;
  return false;
}

/**
 * True when the raw bytes could possibly satisfy the query.
 *
 * Terms are AND-ed within a record, so every term has to appear somewhere in
 * the file for any record in it to match. The filter may only ever answer
 * "maybe" wrongly, never "no": a wrong "maybe" costs a parse, a wrong "no"
 * costs the person the hit they were looking for, silently. Two guards keep it
 * on that side. A term whose own bytes do not survive JSON encoding is not
 * filtered on at all, and a term the bytes do not contain is only believed
 * absent when nothing in the file could have encoded it out of sight.
 *
 * One class of false negative remains and is accepted: the extractor splices
 * text together where it removes a wrapper tag, and renders numbers through
 * `String`, so the extracted text can hold an adjacency the raw bytes never
 * had. A term straddling exactly such a seam would be filtered out. Closing
 * that one was measured and rejected — 428 of the 795 files in the real store
 * hold a wrapper tag with a term character against it (`<command-name>/foo`,
 * `<command-args></command-args>`), so a guard on it would send the majority
 * of the store to the parser. Finding a seam term also means searching for a
 * string that appears nowhere in any transcript, which is not a search a
 * person makes, whereas quoted phrases and Windows paths are.
 */
function couldMatch(buf: Buffer, terms: readonly string[]): boolean {
  for (const term of terms) {
    if (!isPrefilterable(term)) continue;
    if (bufferHasFolded(buf, term)) continue;
    if (couldHideTerm(buf, term)) continue;
    return false;
  }
  return true;
}

/**
 * The uuid a hit points at, or '' for records that carry none. Title markers
 * are the ones with none: a summary marker's `leafUuid` names a record in
 * whichever session was summarized, which need not be this file, so following
 * it would send a client to an offset the uuid is not at.
 */
function docUuid(line: unknown): string {
  const record = line as { uuid?: unknown } | undefined;
  return typeof record?.uuid === 'string' ? record.uuid : '';
}

function docTimestamp(line: unknown): string | undefined {
  const record = line as { timestamp?: unknown } | undefined;
  return typeof record?.timestamp === 'string' ? record.timestamp : undefined;
}

/** Roughly how much memory a doc holds, for the cache budget. */
function docBytes(doc: SearchDoc): number {
  let bytes = DOC_OVERHEAD_BYTES + doc.uuid.length * 2;
  for (const entry of doc.texts) bytes += entry.text.length * 2 + DOC_OVERHEAD_BYTES;
  return bytes;
}

/**
 * Walk a transcript buffer record by record, yielding only the records that
 * contribute searchable text. Streaming rather than array-building so a file
 * too large to cache can still be searched without its extract ever being
 * fully resident.
 */
function* extractDocs(buf: Buffer): Generator<SearchDoc> {
  let offset = 0;
  while (offset < buf.length) {
    const newline = buf.indexOf(NEWLINE, offset);
    const end = newline === -1 ? buf.length : newline;
    const next = newline === -1 ? buf.length : newline + 1;
    if (end > offset) {
      const parsed = parseLine(buf.toString('utf8', offset, end));
      if (parsed !== null) {
        const texts = extractSearchableText(parsed);
        if (texts.length > 0) {
          const line = 'line' in parsed ? parsed.line : undefined;
          yield {
            uuid: docUuid(line),
            timestamp: docTimestamp(line),
            endOffset: next,
            texts,
          };
        }
      }
    }
    offset = next;
  }
}

/**
 * Extracted text per transcript, held under a byte budget and evicted least
 * recently used first. Every read validates against a fresh stat, so an entry
 * is either provably current or not used at all.
 */
export class ExtractCache {
  private readonly entries = new Map<string, CacheEntry>();
  private bytes = 0;

  constructor(private readonly budgetBytes = SEARCH_CACHE_BUDGET_BYTES) {}

  /** Resident extract bytes, for tests and diagnostics. */
  get residentBytes(): number {
    return this.bytes;
  }

  get size(): number {
    return this.entries.size;
  }

  /** Docs for a file whose stat still matches the ones they were taken from. */
  get(path: string, size: number, mtimeMs: number): SearchDoc[] | undefined {
    const entry = this.entries.get(path);
    if (entry === undefined) return undefined;
    if (entry.size !== size || entry.mtimeMs !== mtimeMs) {
      // The file moved on. Drop the extract rather than keep paying for text
      // that no longer describes what is on disk.
      this.entries.delete(path);
      this.bytes -= entry.bytes;
      return undefined;
    }
    // Re-insert so the map's insertion order stays least-recently-used first.
    this.entries.delete(path);
    this.entries.set(path, entry);
    return entry.docs;
  }

  /**
   * Store an extract, evicting older ones to make room. An extract larger than
   * the whole budget is not stored at all: emptying the cache for one file
   * would make every other session slow to serve one that still would not fit.
   */
  set(path: string, size: number, mtimeMs: number, docs: SearchDoc[]): void {
    let bytes = 0;
    for (const doc of docs) bytes += docBytes(doc);
    const existing = this.entries.get(path);
    if (existing !== undefined) {
      this.entries.delete(path);
      this.bytes -= existing.bytes;
    }
    if (bytes > this.budgetBytes) return;
    while (this.bytes + bytes > this.budgetBytes) {
      const oldest = this.entries.keys().next();
      if (oldest.done === true) break;
      const evicted = this.entries.get(oldest.value) as CacheEntry;
      this.entries.delete(oldest.value);
      this.bytes -= evicted.bytes;
    }
    this.entries.set(path, { size, mtimeMs, docs, bytes });
    this.bytes += bytes;
  }

  clear(): void {
    this.entries.clear();
    this.bytes = 0;
  }
}

/** Fields to search, from the toggles the caller sent. */
export function resolveFields(toggles: SearchFieldToggles | undefined): SearchField[] {
  const fields = new Set<SearchField>(DEFAULT_SEARCH_FIELDS);
  if (toggles?.toolOutputs === true) fields.add('tool_output');
  if (toggles?.thinking === false) fields.delete('thinking');
  if (toggles?.toolInputs === false) fields.delete('tool_input');
  return [...fields];
}

interface ScoredHit {
  hit: SearchHit;
  sessionMtimeMs: number;
}

export interface SearchServiceOptions {
  cacheBudgetBytes?: number;
  timeBudgetMs?: number;
  /**
   * Session enumeration. Defaults to a full store scan; injectable so a caller
   * that already holds a fresh listing does not pay for a second one.
   */
  listSessions?: () => Promise<SessionMeta[]>;
  now?: () => number;
}

export class SearchService {
  private readonly cache: ExtractCache;
  private readonly cacheBudgetBytes: number;
  private readonly timeBudgetMs: number;
  private readonly listSessions: () => Promise<SessionMeta[]>;
  private readonly now: () => number;

  constructor(
    private readonly store: ClaudeStore,
    options: SearchServiceOptions = {},
  ) {
    this.cacheBudgetBytes = options.cacheBudgetBytes ?? SEARCH_CACHE_BUDGET_BYTES;
    this.cache = new ExtractCache(this.cacheBudgetBytes);
    this.timeBudgetMs = options.timeBudgetMs ?? SEARCH_TIME_BUDGET_MS;
    this.listSessions = options.listSessions ?? (() => this.store.listAllSessions());
    this.now = options.now ?? (() => Date.now());
  }

  /** Resident extract bytes, for tests and diagnostics. */
  get cachedBytes(): number {
    return this.cache.residentBytes;
  }

  /** Forget every cached extract. Correctness never depends on this. */
  invalidate(): void {
    this.cache.clear();
  }

  /**
   * Search the store. `signal` aborts the scan mid-flight, so a newer search
   * on the same connection can supersede this one; an aborted search rejects
   * with {@link SearchAbortedError} rather than returning a half-answer that
   * looks complete.
   */
  async search(params: SearchParams, signal?: AbortSignal): Promise<SearchResult> {
    const startedAt = this.now();
    if (typeof params.query !== 'string') {
      // The RPC layer hands params through uncast, so this is where a client
      // that sent the wrong shape learns it sent the wrong shape.
      throw new SearchParamsError(`query must be a string, got ${typeof params.query}`);
    }
    const terms = parseQuery(params.query);
    const maxHits = positiveCap(params.maxHits, SEARCH_MAX_HITS, 'maxHits');
    const maxPerSession = positiveCap(
      params.maxHitsPerSession,
      SEARCH_MAX_HITS_PER_SESSION,
      'maxHitsPerSession',
    );
    if (params.fields?.subagents === true) {
      // Sidecars are a separate corpus with no session to open a hit in. Saying
      // so beats accepting the flag and quietly searching without them.
      throw new SearchParamsError('subagent sidecars are not searchable yet');
    }
    const sinceMs = parseSince(params.scope?.since);

    if (terms.length === 0) {
      return {
        hits: [],
        stats: { filesScanned: 0, filesTotal: 0, elapsedMs: this.now() - startedAt, truncated: false },
      };
    }

    const sessions = inScope(await this.listSessions(), params.scope, sinceMs);
    const fields = resolveFields(params.fields);

    const scored: ScoredHit[] = [];
    let filesScanned = 0;
    let truncated = false;

    for (const session of sessions) {
      throwIfAborted(signal);
      if (scored.length >= maxHits) {
        truncated = true;
        break;
      }
      if (this.now() - startedAt >= this.timeBudgetMs) {
        truncated = true;
        break;
      }
      const found = await this.scanSession(session, terms, fields, maxPerSession, sinceMs);
      // A transcript that vanished between enumeration and now was never
      // examined, so counting it would overstate how much of the store the
      // answer covers.
      if (found.examined) filesScanned += 1;
      if (found.dropped) truncated = true;
      for (const hit of found.hits) {
        if (scored.length >= maxHits) {
          truncated = true;
          break;
        }
        scored.push({ hit, sessionMtimeMs: session.mtimeMs });
      }
    }

    scored.sort((a, b) => {
      if (b.hit.score !== a.hit.score) return b.hit.score - a.hit.score;
      if (b.sessionMtimeMs !== a.sessionMtimeMs) return b.sessionMtimeMs - a.sessionMtimeMs;
      return compareIds(a.hit.uuid, b.hit.uuid);
    });

    return {
      hits: scored.map((entry) => entry.hit),
      stats: {
        filesScanned,
        filesTotal: sessions.length,
        elapsedMs: this.now() - startedAt,
        truncated,
      },
    };
  }

  /**
   * Hits from one transcript, capped. `dropped` is true when the session had
   * more matching records than the cap kept, which is what lets the caller
   * report truncation without pretending to a total it did not count.
   */
  private async scanSession(
    session: SessionMeta,
    terms: readonly string[],
    fields: readonly SearchField[],
    maxPerSession: number,
    sinceMs: number | undefined,
  ): Promise<{ hits: SearchHit[]; dropped: boolean; examined: boolean }> {
    let fileStat;
    try {
      fileStat = await stat(session.transcriptPath);
    } catch {
      // The transcript went away between enumeration and now. A session that
      // is not there has no hits; it is not an error for the whole search.
      return { hits: [], dropped: false, examined: false };
    }

    const cached = this.cache.get(session.transcriptPath, fileStat.size, fileStat.mtimeMs);
    if (cached !== undefined) {
      return examined(this.collect(session, cached, terms, fields, maxPerSession, sinceMs));
    }

    let buf: Buffer;
    try {
      buf = await readFile(session.transcriptPath);
    } catch {
      return { hits: [], dropped: false, examined: false };
    }

    // The pre-filter runs before a single JSON.parse. A file that cannot
    // contain every term cannot contain a record that matches all of them, so
    // nothing is extracted for it and nothing is cached — the next search of a
    // different term reads it again, which is far cheaper than parsing it now
    // for a term nobody asked about.
    if (!couldMatch(buf, terms)) return { hits: [], dropped: false, examined: true };

    const docs: SearchDoc[] = [];
    let bytes = 0;
    let cacheable = true;
    for (const doc of extractDocs(buf)) {
      if (cacheable) {
        bytes += docBytes(doc);
        if (bytes > this.cacheBudgetBytes) {
          // Past the budget this file streams: the docs collected so far are
          // dropped and the whole file is re-walked below, matching each doc
          // as it is produced. That costs a second parse of the prefix, and it
          // keeps the extract from ever being resident. The raw buffer is
          // resident either way — the read above holds the whole file.
          cacheable = false;
          docs.length = 0;
        } else {
          docs.push(doc);
        }
      }
      if (!cacheable) {
        // Fall through to a second, uncached pass below rather than matching
        // twice against a partially collected array.
        break;
      }
    }

    if (!cacheable) {
      return examined(
        this.collect(session, extractDocs(buf), terms, fields, maxPerSession, sinceMs),
      );
    }
    this.cache.set(session.transcriptPath, fileStat.size, fileStat.mtimeMs, docs);
    return examined(this.collect(session, docs, terms, fields, maxPerSession, sinceMs));
  }

  private collect(
    session: SessionMeta,
    docs: Iterable<SearchDoc>,
    terms: readonly string[],
    fields: readonly SearchField[],
    maxPerSession: number,
    sinceMs: number | undefined,
  ): { hits: SearchHit[]; dropped: boolean } {
    const now = this.now();
    const found: SearchHit[] = [];
    let matched = 0;

    for (const doc of docs) {
      if (sinceMs !== undefined && doc.timestamp !== undefined) {
        const at = Date.parse(doc.timestamp);
        if (Number.isFinite(at) && at < sinceMs) continue;
      }
      const match = matchRecord(doc.texts, terms, { fields });
      if (match === undefined) continue;
      matched += 1;

      const snippet = buildSnippet(match.text, match.ranges);
      const hit: SearchHit = {
        sessionId: session.sessionId,
        projectPath: session.cwd,
        sessionTitle: session.title,
        uuid: doc.uuid,
        field: match.field,
        snippet: snippet.text,
        ranges: snippet.ranges,
        cursor: String(doc.endOffset),
        score: scoreMatch({
          field: match.field,
          ranges: match.ranges,
          termCount: terms.length,
          timestamp: doc.timestamp ?? session.mtimeMs,
          now,
        }),
      };
      if (doc.timestamp !== undefined) hit.timestamp = doc.timestamp;
      found.push(hit);
    }

    found.sort((a, b) => b.score - a.score || compareIds(a.uuid, b.uuid));
    return { hits: found.slice(0, maxPerSession), dropped: matched > maxPerSession };
  }
}

/** Sessions the scope admits, newest first. */
function inScope(
  sessions: readonly SessionMeta[],
  scope: SearchScope | undefined,
  sinceMs: number | undefined,
): SessionMeta[] {
  const ids = scope?.sessionIds === undefined ? undefined : new Set(scope.sessionIds);
  const kept = sessions.filter((session) => {
    if (scope?.projectPath !== undefined && session.cwd !== scope.projectPath) return false;
    if (ids !== undefined && !ids.has(session.sessionId)) return false;
    // A session last written before the cutoff cannot hold a record after it.
    if (sinceMs !== undefined && session.mtimeMs < sinceMs) return false;
    return true;
  });
  return [...kept].sort((a, b) => b.mtimeMs - a.mtimeMs);
}

function parseSince(since: string | undefined): number | undefined {
  if (since === undefined) return undefined;
  const at = Date.parse(since);
  if (!Number.isFinite(at)) {
    throw new SearchParamsError(`scope.since is not a timestamp: ${JSON.stringify(since)}`);
  }
  return at;
}

/**
 * Order two ids the same way on every machine. `localeCompare` answers by ICU
 * locale, so two daemons could return the same hits in different orders.
 */
function compareIds(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function positiveCap(value: number | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 1) {
    throw new SearchParamsError(`${name} must be a positive integer, got ${JSON.stringify(value)}`);
  }
  if (value > SEARCH_MAX_HITS_LIMIT) {
    throw new SearchParamsError(`${name} must be at most ${SEARCH_MAX_HITS_LIMIT}, got ${value}`);
  }
  return value;
}

/**
 * Tag a session's result as having actually been looked at, so `filesScanned`
 * counts files the search read rather than files it merely enumerated.
 */
function examined(found: { hits: SearchHit[]; dropped: boolean }): {
  hits: SearchHit[];
  dropped: boolean;
  examined: boolean;
} {
  return { hits: found.hits, dropped: found.dropped, examined: true };
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw new SearchAbortedError();
}
