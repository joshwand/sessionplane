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
// Precedence: this index is the fallback, not the primary. ClaudeStore's
// bounded head scan already reads small transcripts end to end and reports an
// exact SessionDiffStat for them, zeros included; SessionService prefers that
// number and only consults this index for the transcripts too large for the
// head window. Nothing here can beat an exact store-derived stat.
//
// Cost control: a session's transcript is scanned once, off the request path,
// and afterwards only its newly appended bytes are read. Scanning is bounded
// three ways — recently active sessions only, a size ceiling per transcript,
// and one scan in flight at a time — so listing sessions never waits on IO it
// did not already need. Sessions outside those bounds simply have no diffStat.

import type { SessionDiffStat } from '@sessionplane/protocol';
import { diffStatOfToolResult, JsonlTailReader, parseLine } from '@sessionplane/transcript';

// The per-result arithmetic lives in @sessionplane/transcript so the store's
// bounded head scan can compute an exact footprint for small transcripts;
// this index only covers the ones too large for that scan. Re-exported here
// because the daemon's callers and tests have always found it at this path.
export { diffStatOfToolResult } from '@sessionplane/transcript';

/** Transcripts idle longer than this are never scanned. */
const RECENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** Transcripts larger than this are skipped; the daemon has seen 251 MB files. */
const MAX_SCAN_BYTES = 16 * 1024 * 1024;

/** Sessions kept in the index; the least recently touched are evicted first. */
const MAX_ENTRIES = 500;

/** How long a failed scan suppresses retries of the same unchanged file. */
const FAILED_RETRY_MS = 30 * 1000;

interface Entry {
  added: number;
  removed: number;
  files: Set<string>;
  reader: JsonlTailReader;
  /** Path the reader is following; a session that moves gets a fresh reader. */
  transcriptPath: string;
  /** File size at the end of the last completed scan. */
  scannedBytes: number;
  /**
   * Source size at the last scan attempt, successful or not. An attempt that
   * threw must not be retried on every list: without this, an entry whose file
   * cannot be opened schedules a stat+open forever.
   */
  attemptedBytes: number;
  /**
   * When the last attempt failed to read anything it could stand behind —
   * threw, or came back with no bytes for a file that has some. An attempt
   * proves nothing about a file it never read, so the size it attempted must
   * not be treated as covered; this timestamp bounds the retry instead, so a
   * transient EMFILE or a file moved mid-relocation costs one attempt per
   * backoff window rather than either a stat+open per list or a dead entry for
   * the life of the process.
   */
  failedAtMs?: number;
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
  /** Backoff before a failed scan of an unchanged file is attempted again. */
  failedRetryMs?: number;
  /** Called after a scan changes a session's totals. */
  onUpdate?: (sessionId: string) => void;
  /** Injectable clock, for tests. */
  now?: () => number;
}

export class DiffStatIndex {
  private readonly entries = new Map<string, Entry>();
  private readonly queue: DiffStatSource[] = [];
  private readonly recentWindowMs: number;
  private readonly maxScanBytes: number;
  private readonly failedRetryMs: number;
  private readonly onUpdate: ((sessionId: string) => void) | undefined;
  private readonly now: () => number;
  private draining = false;
  private disposed = false;
  private scans = 0;

  /** Scans attempted since construction; observable so the bounds are testable. */
  get scanAttempts(): number {
    return this.scans;
  }

  constructor(options: DiffStatIndexOptions = {}) {
    this.recentWindowMs = options.recentWindowMs ?? RECENT_WINDOW_MS;
    this.maxScanBytes = options.maxScanBytes ?? MAX_SCAN_BYTES;
    this.failedRetryMs = options.failedRetryMs ?? FAILED_RETRY_MS;
    this.onUpdate = options.onUpdate;
    this.now = options.now ?? Date.now;
  }

  /**
   * Totals for a session if they have already been computed, scheduling a
   * background scan when they are missing or stale. Never blocks, and never
   * guesses: an unscanned session reports nothing.
   *
   * Eligibility is re-checked on every read, not only before a scan. The
   * index promises numbers for recently active transcripts within the size
   * ceiling; serving a cached entry after the session aged out of that window
   * would make what a client sees depend on whether this daemon process
   * happened to scan the session while it was still fresh. A session outside
   * the window reports nothing here and gets its exact totals from the store's
   * head scan instead, when it is small enough for one.
   */
  get(source: DiffStatSource): SessionDiffStat | undefined {
    const entry = this.entries.get(source.sessionId);
    if (!this.eligible(source)) return undefined;
    if (entry !== undefined) {
      entry.lastUsedMs = this.now();
      if (this.isStale(entry, source)) this.schedule(source);
      if (!entry.ready) return undefined;
      return { added: entry.added, removed: entry.removed, files: entry.files.size };
    }
    this.schedule(source);
    return undefined;
  }

  /** True when the entry no longer describes the file the source names. */
  private isStale(entry: Entry, source: DiffStatSource): boolean {
    if (entry.transcriptPath !== source.transcriptPath) return true;
    if (entry.failedAtMs !== undefined) {
      // The file may well be readable again — it may never have been the file
      // that was at fault. A changed size is fresh evidence and reopens the
      // question immediately; otherwise the backoff decides.
      if (entry.attemptedBytes !== source.sizeBytes) return true;
      return this.now() - entry.failedAtMs >= this.failedRetryMs;
    }
    if (entry.attemptedBytes !== source.sizeBytes) return true;
    return entry.ready && entry.scannedBytes !== source.sizeBytes;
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
        transcriptPath: source.transcriptPath,
        scannedBytes: 0,
        attemptedBytes: -1,
        ready: false,
        scanning: false,
        lastUsedMs: this.now(),
      };
      this.entries.set(source.sessionId, entry);
      this.evictOverflow();
    } else if (entry.transcriptPath !== source.transcriptPath) {
      // The session's transcript moved (a relocated project dir, or a fork
      // written next to its source). The reader is pinned to the path it was
      // built with, and its inode check only catches replacement in place, so
      // the totals from here on would describe a file nobody is reading.
      entry.reader = new JsonlTailReader(source.transcriptPath);
      entry.transcriptPath = source.transcriptPath;
      entry.added = 0;
      entry.removed = 0;
      entry.files = new Set<string>();
      entry.scannedBytes = 0;
      entry.ready = false;
    }
    entry.scanning = true;
    entry.attemptedBytes = source.sizeBytes;
    this.scans += 1;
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
      // A vanished file reads as zero lines without throwing, which would
      // otherwise publish {0,0,0} as though the scan had proven it. Totals
      // only mean something once bytes have actually gone through the reader.
      if (entry.reader.currentOffset > 0 || source.sizeBytes === 0) {
        entry.ready = true;
        delete entry.failedAtMs;
      } else {
        entry.failedAtMs = this.now();
      }
    } catch {
      // Unreadable or vanished mid-scan: leave what we have and retry once the
      // backoff has passed, on the next list that still finds the session
      // eligible.
      entry.failedAtMs = this.now();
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
