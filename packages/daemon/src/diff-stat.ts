// DiffStatIndex: per-session edit totals (+added, -removed, files touched)
// summed from the structuredPatch payloads Claude Code writes next to every
// file-tool result.
//
// Source choice: the transcript's own toolUseResult.structuredPatch, not the
// file-history backups under <claudeDir>/file-history/<sessionId>/. The
// backups only name a sha256 of the edited path, so line counts would mean
// reading every backup version and diffing it against the next one, and the
// original paths cannot even be recovered from the names. The patches are
// already sitting in the transcript in exactly the form needed.
//
// Cost control: a session's transcript is scanned once, off the request path,
// and afterwards only its newly appended bytes are read. Scanning is bounded
// three ways — recently active sessions only, a size ceiling per transcript,
// and one scan in flight at a time — so listing sessions never waits on IO it
// did not already need. Sessions outside those bounds simply have no diffStat.

import type { SessionDiffStat } from '@vsagent/protocol';
import { JsonlTailReader, parseLine, type RawStructuredPatchHunk } from '@vsagent/transcript';

/** Transcripts idle longer than this are never scanned. */
const RECENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** Transcripts larger than this are skipped; the daemon has seen 251 MB files. */
const MAX_SCAN_BYTES = 16 * 1024 * 1024;

/** Sessions kept in the index; the least recently touched are evicted first. */
const MAX_ENTRIES = 500;

interface Entry {
  added: number;
  removed: number;
  files: Set<string>;
  reader: JsonlTailReader;
  /** File size at the end of the last completed scan. */
  scannedBytes: number;
  /** True once a scan has completed, so the totals mean something. */
  ready: boolean;
  scanning: boolean;
  lastUsedMs: number;
}

export interface DiffStatSource {
  sessionId: string;
  transcriptPath: string;
  sizeBytes: number;
  mtimeMs: number;
}

export interface DiffStatIndexOptions {
  recentWindowMs?: number;
  maxScanBytes?: number;
  /** Called after a scan changes a session's totals. */
  onUpdate?: (sessionId: string) => void;
  /** Injectable clock, for tests. */
  now?: () => number;
}

/** Line counts carried by one file-tool result, or undefined for other tools. */
export function diffStatOfToolResult(result: unknown): SessionDiffStat | undefined {
  if (typeof result !== 'object' || result === null) return undefined;
  const record = result as {
    type?: unknown;
    filePath?: unknown;
    content?: unknown;
    originalFile?: unknown;
    structuredPatch?: unknown;
  };
  const filePath = typeof record.filePath === 'string' ? record.filePath : undefined;
  if (filePath === undefined) return undefined;
  const hunks = Array.isArray(record.structuredPatch)
    ? (record.structuredPatch as RawStructuredPatchHunk[])
    : undefined;
  if (hunks === undefined) return undefined;

  let added = 0;
  let removed = 0;
  for (const hunk of hunks) {
    if (!Array.isArray(hunk?.lines)) continue;
    for (const line of hunk.lines) {
      if (typeof line !== 'string') continue;
      if (line.startsWith('+')) added += 1;
      else if (line.startsWith('-')) removed += 1;
    }
  }
  // Writing a new file records an empty patch and carries the whole file as
  // content instead, so the patch alone would score the write as zero lines.
  if (hunks.length === 0 && record.type === 'create') {
    added = countLines(record.content);
    removed = countLines(record.originalFile);
  }
  return { added, removed, files: 1 };
}

function countLines(value: unknown): number {
  if (typeof value !== 'string' || value.length === 0) return 0;
  const withoutTrailingNewline = value.endsWith('\n') ? value.slice(0, -1) : value;
  return withoutTrailingNewline.split('\n').length;
}

export class DiffStatIndex {
  private readonly entries = new Map<string, Entry>();
  private readonly queue: DiffStatSource[] = [];
  private readonly recentWindowMs: number;
  private readonly maxScanBytes: number;
  private readonly onUpdate: ((sessionId: string) => void) | undefined;
  private readonly now: () => number;
  private draining = false;
  private disposed = false;

  constructor(options: DiffStatIndexOptions = {}) {
    this.recentWindowMs = options.recentWindowMs ?? RECENT_WINDOW_MS;
    this.maxScanBytes = options.maxScanBytes ?? MAX_SCAN_BYTES;
    this.onUpdate = options.onUpdate;
    this.now = options.now ?? Date.now;
  }

  /**
   * Totals for a session if they have already been computed, scheduling a
   * background scan when they are missing or stale. Never blocks, and never
   * guesses: an unscanned session reports nothing.
   */
  get(source: DiffStatSource): SessionDiffStat | undefined {
    const entry = this.entries.get(source.sessionId);
    if (entry !== undefined) {
      entry.lastUsedMs = this.now();
      if (entry.scannedBytes !== source.sizeBytes) this.schedule(source);
      if (!entry.ready) return undefined;
      return { added: entry.added, removed: entry.removed, files: entry.files.size };
    }
    this.schedule(source);
    return undefined;
  }

  /** Totals for a session, computed now if they are missing. Used by tests and eager callers. */
  async compute(source: DiffStatSource): Promise<SessionDiffStat | undefined> {
    if (!this.eligible(source)) return undefined;
    await this.scan(source);
    const entry = this.entries.get(source.sessionId);
    if (entry === undefined || !entry.ready) return undefined;
    return { added: entry.added, removed: entry.removed, files: entry.files.size };
  }

  private eligible(source: DiffStatSource): boolean {
    if (source.transcriptPath.length === 0) return false;
    if (source.sizeBytes > this.maxScanBytes) return false;
    return this.now() - source.mtimeMs <= this.recentWindowMs;
  }

  private schedule(source: DiffStatSource): void {
    if (this.disposed || !this.eligible(source)) return;
    if (this.queue.some((queued) => queued.sessionId === source.sessionId)) return;
    this.queue.push(source);
    void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      while (!this.disposed) {
        const next = this.queue.shift();
        if (next === undefined) break;
        await this.scan(next);
      }
    } finally {
      this.draining = false;
    }
  }

  private async scan(source: DiffStatSource): Promise<void> {
    let entry = this.entries.get(source.sessionId);
    if (entry !== undefined && entry.scanning) return;
    if (entry === undefined) {
      entry = {
        added: 0,
        removed: 0,
        files: new Set<string>(),
        reader: new JsonlTailReader(source.transcriptPath),
        scannedBytes: 0,
        ready: false,
        scanning: false,
        lastUsedMs: this.now(),
      };
      this.entries.set(source.sessionId, entry);
      this.evictOverflow();
    }
    entry.scanning = true;
    const before = `${entry.added}/${entry.removed}/${entry.files.size}`;
    try {
      const { lines, reset } = await entry.reader.read();
      if (reset) {
        // The transcript was truncated or replaced; the old totals describe a
        // file that no longer exists.
        entry.added = 0;
        entry.removed = 0;
        entry.files = new Set<string>();
      }
      for (const text of lines) {
        const parsed = parseLine(text);
        if (parsed === null || parsed.kind !== 'user') continue;
        const result = parsed.line.toolUseResult;
        const delta = diffStatOfToolResult(result);
        if (delta === undefined) continue;
        entry.added += delta.added;
        entry.removed += delta.removed;
        const filePath = (result as { filePath?: string }).filePath;
        if (typeof filePath === 'string') entry.files.add(filePath);
      }
      // The reader's offset, not a fresh stat: bytes appended during the scan
      // must still look unscanned so the next pass picks them up.
      entry.scannedBytes = entry.reader.currentOffset;
      entry.ready = true;
    } catch {
      // Unreadable or vanished mid-scan: leave what we have, retry on the
      // next list that still finds the session eligible.
    } finally {
      entry.scanning = false;
    }
    if (entry.ready && `${entry.added}/${entry.removed}/${entry.files.size}` !== before) {
      this.onUpdate?.(source.sessionId);
    }
  }

  private evictOverflow(): void {
    if (this.entries.size <= MAX_ENTRIES) return;
    const sorted = [...this.entries.entries()].sort((a, b) => a[1].lastUsedMs - b[1].lastUsedMs);
    for (const [sessionId, entry] of sorted) {
      if (this.entries.size <= MAX_ENTRIES) break;
      if (entry.scanning) continue;
      this.entries.delete(sessionId);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.queue.length = 0;
    this.entries.clear();
  }
}
