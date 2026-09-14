/**
 * Policy facade around JobOutputDisk.  The disk class is deliberately a one-job
 * raw store; this class owns the cross-job budget, opaque cursors and readers.
 */
import { lstat, mkdir, open, readdir, readFile, rename } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import {
  JobOutputDisk,
  JobOutputDiskError,
  MAX_CHUNK_BYTES,
  MAX_INDEX_ENTRIES,
  MAX_OUTPUT_BYTES,
  jobOutputDirectory,
  type OutputEntry,
  type OutputManifest,
  type OutputStream,
} from './job-output-disk.js';
import { decodeOutputPrefix } from './job-output-decode.js';
export const DEFAULT_JOB_OUTPUT_BYTES = MAX_OUTPUT_BYTES;
export const DEFAULT_GLOBAL_OUTPUT_BYTES = 128 * 1024 * 1024;
export const MAX_READ_BYTES = 64 * 1024;
export const MAX_READ_LINES = 1000;
const READERS_VERSION = 1;
const STATE_VERSION = 1;
const TERMINAL_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;
export class JobOutputStoreError extends Error {
  constructor(
    message: string,
    readonly code:
      | 'Invalid'
      | 'CursorInvalid'
      | 'CursorConflict'
      | 'LimitExceeded'
      | 'Unavailable'
      | 'Corrupt',
  ) {
    super(message);
    this.name = 'JobOutputStoreError';
  }
}

/** Computes a byte delta only for two canonical cursors in one job/generation. */
export function cursorDistance(jobId: string, start: string, end: string): number {
  try {
    const parse = (cursor: string) => {
      if (!cursor.startsWith('joc1.')) throw new Error();
      const value = JSON.parse(Buffer.from(cursor.slice(5), 'base64url').toString('utf8'));
      if (!value || value.j !== jobId || typeof value.g !== 'string' || !value.g || !Number.isSafeInteger(value.o) || value.o < 0) throw new Error();
      return value as { g: string; o: number };
    };
    const a = parse(start); const b = parse(end);
    if (a.g !== b.g || b.o < a.o) throw new Error();
    return b.o - a.o;
  } catch { throw new JobOutputStoreError('Output cursor is invalid.', 'CursorInvalid'); }
}
export interface JobOutputStoreOptions {
  maxJobBytes?: number;
  maxGlobalBytes?: number;
  now?: () => Date;
  /** Test seam immediately before readers.json is renamed. */
  faults?: {
    beforeReadersRename?: () => void | Promise<void>;
    beforeStateWrite?: () => void | Promise<void>;
  };
  /** Limit this instance to one job.  A supervisor uses this so it never
   * discovers or compacts another job's store. */
  jobId?: string;
  /** Jobs owned by a live supervisor.  A daemon must not load these disks. */
  excludeJobIds?: ReadonlySet<string>;
  /** Supervisor test seam; production retains the disk default. */
  maxIndexEntries?: number;
}
export interface OutputCursorRange {
  start: string;
  end: string;
}
export interface OutputChunk {
  stream: OutputStream | 'combined';
  text: string;
  start: string;
  end: string;
  at: string;
  binary?: boolean;
  controls?: boolean;
}
export interface ReadOutputRequest {
  jobId: string;
  after?: string;
  before?: string;
  maxBytes?: number;
  maxLines?: number;
}
export interface ReadOutputResult extends OutputCursorRange {
  jobId: string;
  chunks: OutputChunk[];
  hasMore: boolean;
  truncated: boolean;
  removedUnread: OutputCursorRange[];
}
/** Owner-only bounded suffix view. Its cursors are ordinary validated output cursors. */
export interface ReadOutputTailRequest extends ReadOutputRequest {}
export interface OutputProjection {
  jobId: string;
  start: string;
  end: string;
  startCursor: string;
  endCursor: string;
  unreadBytes: number;
  retainedBytes: number;
  removedUnreadBytes: number;
  removedUnread: OutputCursorRange[];
  readerCursor: string;
  lastOutputAt?: string;
  terminalAt?: string;
}
export interface AckAgentRequest {
  jobId: string;
  sessionId: string;
  through: string;
  expectedPrevious?: string;
}
type Readers = {
  version: 1;
  readers: Record<
    string,
    {
      cursor: string;
      removedBytes: number;
    }
  >;
};
type State = {
  version: 1;
  terminalAt?: string;
  capBytes?: number;
  capGeneration?: number;
};
export interface OwnerMaintenance { jobId: string; capBytes: number; retainedBytes: number; generation: number; terminalAt?: string; }
/** A single daemon-wide instance must own all calls, including discovery. */
export class JobOutputStore {
  private queue = Promise.resolve();
  private readonly disks = new Map<string, JobOutputDisk>();
  private readonly terminal = new Map<string, string | undefined>();
  private readonly caps = new Map<string, { bytes: number; generation: number }>();
  private loaded = false;
  maxJobBytes: number;
  readonly maxGlobalBytes: number;
  readonly maxIndexEntries: number;
  private readonly scopedJobId: string | undefined;
  constructor(
    readonly vsagentDir: string,
    private readonly options: JobOutputStoreOptions = {},
  ) {
    if (options.jobId !== undefined) validJob(options.jobId);
    this.scopedJobId = options.jobId;
    if (options.excludeJobIds !== undefined) this.excluded = new Set(options.excludeJobIds);
    this.maxJobBytes = limit(
      options.maxJobBytes,
      DEFAULT_JOB_OUTPUT_BYTES,
      DEFAULT_JOB_OUTPUT_BYTES,
      'maxJobBytes',
    );
    this.maxGlobalBytes = limit(
      options.maxGlobalBytes,
      DEFAULT_GLOBAL_OUTPUT_BYTES,
      DEFAULT_GLOBAL_OUTPUT_BYTES,
      'maxGlobalBytes',
    );
    this.maxIndexEntries = limit(options.maxIndexEntries, MAX_INDEX_ENTRIES, MAX_INDEX_ENTRIES, 'maxIndexEntries');
  }
  private readonly excluded = new Set<string>();
  async load() {
    return this.serial(async () => {
      if (this.loaded) return this.discoverLoaded();
      await safeDirectory(join(this.vsagentDir, 'jobs'), true);
      for (const id of await this.discoverIds()) {
        const disk = this.disk(id);
        await disk.load();
        const state = await this.readState(id); this.terminal.set(id, state.terminalAt); if (state.capBytes !== undefined) this.caps.set(id, { bytes: state.capBytes, generation: state.capGeneration ?? 0 });
      }
      this.loaded = true;
      await this.maintainInner(this.options.now?.() ?? new Date());
      return this.discoverLoaded();
    });
  }
  async discover() {
    return this.serial(async () => {
      this.ready();
      for (const id of await this.discoverIds())
        if (!this.disks.has(id)) {
          await this.disk(id).load();
          const state = await this.readState(id); this.terminal.set(id, state.terminalAt); if (state.capBytes !== undefined) this.caps.set(id, { bytes: state.capBytes, generation: state.capGeneration ?? 0 });
        }
      return this.discoverLoaded();
    });
  }
  async append(
    jobId: string,
    stream: OutputStream,
    input: Uint8Array,
    at = (this.options.now?.() ?? new Date()).toISOString(),
  ) {
      const bytes = Buffer.from(input);
    return this.serial(async () => {
      this.ready();
      validJob(jobId);
      if (stream !== 'stdout' && stream !== 'stderr')
        throw new JobOutputStoreError('Invalid output stream.', 'Invalid');
      if (typeof at !== 'string' || at.length > 128 || Number.isNaN(Date.parse(at)))
        throw new JobOutputStoreError('Invalid output timestamp.', 'Invalid');
      const disk = await this.loadedDisk(jobId); const cap = this.capFor(jobId);
      const chunk = Math.min(MAX_CHUNK_BYTES, cap || MAX_CHUNK_BYTES, this.maxGlobalBytes);
      for (let offset = 0; offset < bytes.length; offset += chunk) {
        const part = bytes.subarray(offset, Math.min(bytes.length, offset + chunk));
        if (cap > 0) { await this.makeRoom(jobId, part.length); await disk.append(stream, part, at); }
        else await disk.discard(stream, part, at);
      }
      return this.cursor(jobId, disk.snapshot().logicalEnd);
    });
  }
  async readOutput(request: ReadOutputRequest): Promise<ReadOutputResult> {
    const captured = { ...request };
    return this.serial(() => this.readOutputInner(captured));
  }
  private async readOutputInner(captured: ReadOutputRequest): Promise<ReadOutputResult> {
      this.ready();
      const disk = await this.loadedDisk(captured.jobId);
      const manifest = disk.snapshot();
      const maxBytes = limit(captured.maxBytes, MAX_READ_BYTES, MAX_READ_BYTES, 'maxBytes');
      const maxLines = limit(captured.maxLines, MAX_READ_LINES, MAX_READ_LINES, 'maxLines');
      const after =
        captured.after === undefined
          ? 0
          : this.parseCursor(captured.jobId, captured.after, manifest);
      const before =
        captured.before === undefined
          ? manifest.logicalEnd
          : this.parseCursor(captured.jobId, captured.before, manifest);
      await this.assertUtf8Boundary(disk, manifest, after);
      await this.assertUtf8Boundary(disk, manifest, before);
      if (before < after) throw new JobOutputStoreError('before precedes after.', 'CursorInvalid');
      let position = after;
      let truncated = missingRanges(manifest, after).some((range) => range.start < before);
      const chunks: OutputChunk[] = [];
      let remainingBytes = maxBytes;
      let remainingLines = maxLines;
      for (let i = 0; i < manifest.entries.length && position < before; ) {
        const first = manifest.entries[i]!;
        if (first.logicalEnd <= position) {
          i++;
          continue;
        }
        if (first.logicalStart > position) {
          truncated = true;
          position = Math.min(first.logicalStart, before);
          if (position >= before) break;
        }
        const run: OutputEntry[] = [];
        let runEnd = position;
        let stream: OutputStream | 'combined' = first.stream;
        let at = first.at;
        for (; i < manifest.entries.length; i++) {
          const e = manifest.entries[i]!;
          if (e.logicalStart !== runEnd && run.length) break;
          if (e.logicalEnd <= position) continue;
          if (e.logicalStart > position && !run.length) break;
          const start = Math.max(position, e.logicalStart);
          if (start >= before) break;
          run.push({
            ...e,
            logicalStart: start,
            logicalEnd: Math.min(e.logicalEnd, before),
            physicalStart: e.physicalStart + start - e.logicalStart,
            physicalEnd: e.physicalStart + Math.min(e.logicalEnd, before) - e.logicalStart,
          });
          runEnd = run[run.length - 1]!.logicalEnd;
          if (e.stream !== stream) stream = 'combined';
          if (e.at !== at) stream = 'combined';
          if (runEnd >= before) {
            i++;
            break;
          }
        }
        if (!run.length) {
          i++;
          continue;
        }
        const raw = await this.readRun(disk, run, Math.min(MAX_READ_BYTES + 3, remainingBytes + 3));
        const next = manifest.entries[i];
        const finalAtGap = runEnd < before && next !== undefined && next.logicalStart > runEnd;
        const decoded = decodeOutputPrefix(raw, {
          maxBytes: remainingBytes,
          maxLines: remainingLines,
          final: Boolean(this.terminal.get(captured.jobId)) || finalAtGap,
        });
        if (!decoded.consumedBytes && decoded.minimumBytes !== undefined && !chunks.length)
          throw new JobOutputStoreError(
            'Read limit is too small for the next output token.',
            'LimitExceeded',
          );
        const endOffset = run[0]!.logicalStart + decoded.consumedBytes;
        if (decoded.consumedBytes)
          chunks.push({
            stream,
            text: decoded.text,
            start: this.cursor(captured.jobId, run[0]!.logicalStart),
            end: this.cursor(captured.jobId, endOffset),
            at,
            ...(decoded.binary ? { binary: true } : {}),
            ...(decoded.controls ? { controls: true } : {}),
          });
        // A valid UTF-8 prefix at the current physical end is intentionally not
        // consumed.  Returning the run end here would make the next cursor point
        // into a continuation byte and permanently corrupt the stream.
        position = endOffset;
        remainingBytes -= Math.max(decoded.consumedBytes, Buffer.byteLength(decoded.text));
        remainingLines -= decoded.lines;
        if (
          decoded.needsMoreBytes ||
          decoded.consumedBytes < raw.length ||
          !remainingBytes ||
          !remainingLines
        )
          break;
      }
      // A fully expired requested interval has no retained tail to wait
      // for. Return its logical end once so clients do not poll an empty
      // page forever. Retained incomplete UTF-8 remains at its start.
      if (
        !chunks.length &&
        truncated &&
        !manifest.entries.some((entry) => entry.logicalEnd > after && entry.logicalStart < before)
      )
        position = before;
      const end = this.cursor(captured.jobId, position);
      const removedUnread = missingRanges(manifest, after)
        .filter((range) => range.start < before)
        .map((range) => ({
          start: this.cursor(captured.jobId, range.start),
          end: this.cursor(captured.jobId, Math.min(range.end, before)),
        }));
      return {
        jobId: captured.jobId,
        chunks,
        start: this.cursor(captured.jobId, after),
        end,
        truncated,
        hasMore: position < before,
        removedUnread,
      };
  }
  /**
   * Finds a suffix start from no more than 64KiB of the final contiguous
   * retained run.  The ordinary reader then performs all UTF-8 validation and
   * rendering, so this never manufactures a cursor from decoded text.
   */
  async readOutputTail(request: ReadOutputTailRequest): Promise<ReadOutputResult> {
    const captured = { ...request };
    return this.serial(async () => {
      this.ready();
      const disk = await this.loadedDisk(captured.jobId); const manifest = disk.snapshot();
      const before = captured.before === undefined ? manifest.logicalEnd : this.parseCursor(captured.jobId, captured.before, manifest);
      const after = captured.after === undefined ? 0 : this.parseCursor(captured.jobId, captured.after, manifest);
      await this.assertUtf8Boundary(disk, manifest, after); await this.assertUtf8Boundary(disk, manifest, before);
      if (before < after) throw new JobOutputStoreError('before precedes after.', 'CursorInvalid');
      const maxBytes = limit(captured.maxBytes, MAX_READ_BYTES, MAX_READ_BYTES, 'maxBytes');
      const maxLines = limit(captured.maxLines, MAX_READ_LINES, MAX_READ_LINES, 'maxLines');
      const originalGaps = missingRanges(manifest, after).filter((range) => range.start < before).map((range) => ({ start: this.cursor(captured.jobId, range.start), end: this.cursor(captured.jobId, Math.min(range.end, before)) }));
      if (maxBytes < 6) throw new JobOutputStoreError('Tail read limit is too small for safely escaped output.', 'LimitExceeded');
      const entries: OutputEntry[] = []; let wanted = MAX_READ_BYTES; let expected = before; let trailingGap: { start: number; end: number } | undefined;
      for (let i = manifest.entries.length - 1; i >= 0 && wanted > 0; i--) {
        const entry = manifest.entries[i]!;
        if (entry.logicalStart >= before) continue;
        if (entry.logicalEnd < expected) {
          if (entries.length) break; // never concatenate raw bytes across an interior gap
          trailingGap = { start: entry.logicalEnd, end: expected }; expected = entry.logicalEnd;
        }
        const end = Math.min(entry.logicalEnd, expected); const startAt = Math.max(entry.logicalStart, after, end - wanted);
        if (startAt >= end) continue;
        entries.unshift({ ...entry, logicalStart: startAt, logicalEnd: end, physicalStart: entry.physicalStart + startAt - entry.logicalStart, physicalEnd: entry.physicalStart + end - entry.logicalStart });
        wanted -= end - startAt; expected = startAt;
        if (startAt > entry.logicalStart) break;
      }
      if (!entries.length) return this.readOutputInner({ ...captured, after: this.cursor(captured.jobId, before), before: this.cursor(captured.jobId, before) });
      const raw = await this.readRun(disk, entries, MAX_READ_BYTES);
      // Every raw byte can expand to six rendered bytes (`&quot;`). Reserve that
      // worst case before using the
      // ordinary decoded-byte limit, so a tail read reaches the final byte.
      let index = Math.max(0, raw.length - Math.floor(maxBytes / 6)); let lines = raw.length && raw.at(-1) !== 0x0a ? 1 : 0;
      for (let i = raw.length - 1; i >= index; i--) if (raw[i] === 0x0a && ++lines > maxLines) { index = i + 1; break; }
      let logical = logicalAt(entries, index);
      // Advance at most three bytes if this scan cut a valid code point.
      for (let count = 0; count < 4; count++, logical++) {
        try { await this.assertUtf8Boundary(disk, manifest, logical); break; }
        catch (error) { if (!(error instanceof JobOutputStoreError) || error.code !== 'CursorInvalid' || logical >= before) throw error; }
      }
      const result = await this.readOutputInner({ ...captured, after: this.cursor(captured.jobId, logical), before: this.cursor(captured.jobId, before) });
      return originalGaps.length ? { ...result, truncated: true, removedUnread: originalGaps } : result;
    });
  }
  async projection(jobId: string, targetSessionId?: string): Promise<OutputProjection> {
    return this.serial(async () => {
      this.ready();
      const disk = await this.loadedDisk(jobId);
      const m = disk.snapshot();
      const readers = await this.readReaders(jobId);
      const reader = targetSessionId === undefined ? undefined : readers.readers[`agent:${session(targetSessionId)}`];
      const watermark = reader ? this.parseCursor(jobId, reader.cursor, m) : 0;
      const retainedAfter = retainedBytesAfter(m, watermark);
      const start = this.cursor(jobId, m.entries[0]?.logicalStart ?? m.logicalEnd);
      const end = this.cursor(jobId, m.logicalEnd);
      const terminalAt = this.terminal.get(jobId);
      const lastOutputAt = m.entries.at(-1)?.at;
      const removedUnread = missingRanges(m, watermark).map((range) => ({
        start: this.cursor(jobId, range.start),
        end: this.cursor(jobId, range.end),
      }));
      return {
        jobId,
        start,
        end,
        startCursor: start,
        endCursor: end,
        unreadBytes: retainedAfter,
        retainedBytes: m.physicalEnd,
        removedUnreadBytes: removedUnread.reduce(
          (n, range) => n + cursorOffset(range.end) - cursorOffset(range.start),
          0,
        ),
        removedUnread,
        readerCursor: reader?.cursor ?? this.cursor(jobId, 0),
        ...(lastOutputAt === undefined ? {} : { lastOutputAt }),
        ...(terminalAt === undefined ? {} : { terminalAt }),
      };
    });
  }
  async ackAgent(request: AckAgentRequest) {
    const captured = { ...request };
    return this.serial(async () => {
      this.ready();
      const disk = await this.loadedDisk(captured.jobId);
      const m = disk.snapshot();
      const through = this.parseCursor(captured.jobId, captured.through, m);
      await this.assertUtf8Boundary(disk, m, through);
      const key = `agent:${session(captured.sessionId)}`;
      const readers = await this.readReaders(captured.jobId);
      const current = readers.readers[key]?.cursor ?? this.cursor(captured.jobId, 0);
      if (captured.expectedPrevious !== undefined && captured.expectedPrevious !== current)
        throw new JobOutputStoreError('Reader watermark moved concurrently.', 'CursorConflict');
      const prior = this.parseCursor(captured.jobId, current, m);
      if (through < prior)
        throw new JobOutputStoreError('Reader watermark cannot move backwards.', 'CursorConflict');
      readers.readers[key] = {
        cursor: this.cursor(captured.jobId, through),
        removedBytes: removedBytesAfter(m, through),
      };
      await this.writeReaders(captured.jobId, readers);
      return readers.readers[key]!.cursor;
    });
  }
  async setTerminal(jobId: string, at = (this.options.now?.() ?? new Date()).toISOString()) {
    return this.serial(async () => {
      this.ready();
      const disk = await this.loadedDisk(jobId);
      if (Number.isNaN(Date.parse(at)))
        throw new JobOutputStoreError('Invalid terminal timestamp.', 'Invalid');
      const prior = await this.readState(jobId);
      await this.writeState(jobId, { version: 1, ...(prior?.capBytes === undefined ? {} : { capBytes: prior.capBytes, capGeneration: prior.capGeneration }), terminalAt: at });
      await this.retain(jobId, terminalRanges(disk.snapshot()));
      this.terminal.set(jobId, at);
    });
  }
  /** Owner-only maintenance: compacts before durably lowering its append cap. */
  async maintainOwner(jobId: string, capBytes?: number): Promise<OwnerMaintenance> {
    return this.serial(async () => {
      this.ready(); validJob(jobId); if (this.scopedJobId !== undefined && this.scopedJobId !== jobId) throw new JobOutputStoreError('Owner maintenance job is not scoped.', 'Invalid'); const disk = await this.loadedDisk(jobId); const prior = await this.readState(jobId);
      const current = prior.capBytes ?? this.maxJobBytes; const next = capBytes ?? current;
      if (!Number.isSafeInteger(next) || next < 0 || next > current || next > DEFAULT_JOB_OUTPUT_BYTES) throw new JobOutputStoreError('Output cap is invalid.', 'Invalid');
      while (disk.snapshot().physicalEnd > next) await this.dropOldest(jobId);
      const generation = (prior.capGeneration ?? 0) + (next === current && prior.capBytes !== undefined ? 0 : 1);
      if (next !== current || prior.capBytes === undefined) await this.writeState(jobId, { version: 1, ...(prior.terminalAt === undefined ? {} : { terminalAt: prior.terminalAt }), capBytes: next, capGeneration: generation });
      this.caps.set(jobId, { bytes: next, generation });
      const state = await this.readState(jobId);
      return { jobId, capBytes: next, retainedBytes: disk.snapshot().physicalEnd, generation: state?.capGeneration ?? generation, ...(state?.terminalAt === undefined ? {} : { terminalAt: state.terminalAt }) };
    });
  }
  async maintain(now = this.options.now?.() ?? new Date()) {
    return this.serial(() => this.maintainInner(now));
  }
  /** The registry has durably retired this job and fenced all callers. Forget
   * local accounting without touching the quarantined owner directory. */
  async forget(jobId: string): Promise<void> {
    return this.serial(async () => {
      this.ready(); validJob(jobId);
      this.disks.delete(jobId); this.terminal.delete(jobId); this.caps.delete(jobId);
    });
  }
  private async maintainInner(now: Date) {
    for (const [id, terminalAt] of this.terminal) {
      const disk = await this.loadedDisk(id);
      if (terminalAt) {
        await this.retain(id, terminalRanges(disk.snapshot()));
        if (now.getTime() - Date.parse(terminalAt) >= TERMINAL_EXPIRY_MS) await this.retain(id, []);
      }
      while (disk.snapshot().physicalEnd > this.capFor(id)) await this.dropOldest(id);
    }
    await this.enforceGlobal();
  }
  private async makeRoom(id: string, incoming: number) {
    const disk = await this.loadedDisk(id);
    while (
      disk.snapshot().physicalEnd + incoming > this.capFor(id) ||
      disk.snapshot().entries.length >= this.maxIndexEntries
    ) {
      const m = disk.snapshot();
      if (!m.entries.length)
        throw new JobOutputStoreError(
          'Output capacity is too small for one chunk.',
          'LimitExceeded',
        );
      await this.dropOldest(id);
    }
    await this.enforceGlobal(incoming, id);
  }
  private capFor(id: string): number { return this.caps.get(id)?.bytes ?? this.maxJobBytes; }
  private async enforceGlobal(incoming = 0, exempt?: string) {
    while (this.totalBytes() + incoming > this.maxGlobalBytes) {
      const candidates = [...this.disks]
        .filter(([id, d]) => id !== exempt && d.snapshot().entries.length)
        .sort((a, b) =>
          a[1].snapshot().entries[0]!.at.localeCompare(b[1].snapshot().entries[0]!.at),
        );
      const chosen =
        candidates[0] ??
        (exempt ? ([exempt, this.disks.get(exempt)!] as [string, JobOutputDisk]) : undefined);
      if (!chosen)
        throw new JobOutputStoreError('Global output capacity is too small.', 'LimitExceeded');
      const before = this.totalBytes();
      await this.dropOldest(chosen[0]);
      if (this.totalBytes() >= before)
        throw new JobOutputStoreError(
          'Global output capacity cannot make progress.',
          'LimitExceeded',
        );
    }
  }
  private async dropOldest(id: string) {
    const m = (await this.loadedDisk(id)).snapshot();
    const entries = m.entries;
    if (!entries.length) return;
    await this.retain(
      id,
      entries.slice(1).map((e) => ({ start: e.logicalStart, end: e.logicalEnd })),
    );
  }
  private async retain(
    id: string,
    ranges: {
      start: number;
      end: number;
    }[],
  ) {
    const disk = await this.loadedDisk(id);
    await disk.rewriteKeepLogicalRanges(ranges);
  }
  private async readRun(disk: JobOutputDisk, entries: OutputEntry[], wanted: number) {
    const buffers: Buffer[] = [];
    let left = wanted;
    for (const e of entries) {
      if (!left) break;
      const n = Math.min(left, e.physicalEnd - e.physicalStart);
      buffers.push(await disk.readPhysical(e.physicalStart, n));
      left -= n;
      if (n < e.physicalEnd - e.physicalStart) break;
    }
    return Buffer.concat(buffers);
  }
  private async assertUtf8Boundary(disk: JobOutputDisk, manifest: OutputManifest, offset: number) {
    const current = await logicalByte(disk, manifest, offset);
    if (current === undefined || !continuationByte(current)) return;
    let lead = offset - 1;
    for (let count = 0; count < 3; count++, lead--) {
      const byte = await logicalByte(disk, manifest, lead);
      if (byte === undefined) return;
      if (!continuationByte(byte)) {
        const width = utf8Width(byte);
        if (!width || offset - lead >= width) return;
        const candidate = await Promise.all(
          Array.from({ length: width }, (_, index) => logicalByte(disk, manifest, lead + index)),
        );
        const available = candidate.filter((value): value is number => value !== undefined);
        if (
          (candidate.every((value): value is number => value !== undefined) &&
            validUtf8(Buffer.from(candidate))) ||
          validUtf8Prefix(Buffer.from(available))
        )
          throw new JobOutputStoreError(
            'Output cursor splits a UTF-8 code point.',
            'CursorInvalid',
          );
        return;
      }
    }
  }
  private cursor(jobId: string, offset: number) {
    const m = this.disks.get(jobId)!.snapshot();
    return `joc1.${Buffer.from(JSON.stringify({ j: jobId, g: m.generation, o: offset })).toString('base64url')}`;
  }
  private parseCursor(jobId: string, value: string, m: OutputManifest) {
    try {
      if (typeof value !== 'string' || value.length > 512 || !value.startsWith('joc1.'))
        throw new Error();
      const body = JSON.parse(Buffer.from(value.slice(5), 'base64url').toString('utf8'));
      if (
        !body ||
        body.j !== jobId ||
        body.g !== m.generation ||
        !Number.isSafeInteger(body.o) ||
        body.o < 0 ||
        body.o > m.logicalEnd ||
        this.cursor(jobId, body.o) !== value
      )
        throw new Error();
      return body.o as number;
    } catch {
      throw new JobOutputStoreError('Output cursor is invalid.', 'CursorInvalid');
    }
  }
  private disk(id: string) {
    if ((this.scopedJobId !== undefined && id !== this.scopedJobId) || this.excluded.has(id))
      throw new JobOutputStoreError('Output store does not own this job.', 'Unavailable');
    let disk = this.disks.get(id);
    if (!disk) {
      disk = JobOutputDisk.forJob(this.vsagentDir, id);
      this.disks.set(id, disk);
    }
    return disk;
  }
  private async loadedDisk(id: string) {
    const d = this.disk(id);
    try {
      await d.load();
      if (!this.terminal.has(id)) { const state = await this.readState(id); this.terminal.set(id, state.terminalAt); if (state.capBytes !== undefined) this.caps.set(id, { bytes: state.capBytes, generation: state.capGeneration ?? 0 }); }
      return d;
    } catch (error) {
      this.disks.delete(id);
      this.terminal.delete(id);
      throw error;
    }
  }
  private async discoverIds() {
    const root = join(this.vsagentDir, 'jobs');
    const names = await readdir(root);
    const ids: string[] = [];
    for (const id of names) {
      try {
        validJob(id);
        const stat = await lstat(join(root, id));
        if (stat.isDirectory() && !stat.isSymbolicLink()
          && (this.scopedJobId === undefined || id === this.scopedJobId)
          && !this.excluded.has(id)) ids.push(id);
      } catch {
        /* untrusted entries are not jobs */
      }
    }
    return ids;
  }
  private discoverLoaded() {
    return [...this.disks.keys()].sort();
  }
  private totalBytes() {
    return [...this.disks.values()].reduce((n, disk) => n + disk.snapshot().physicalEnd, 0);
  }
  private readersPath(id: string) {
    return join(jobOutputDirectory(this.vsagentDir, id), 'readers.json');
  }
  private statePath(id: string) {
    return join(jobOutputDirectory(this.vsagentDir, id), 'output-state.json');
  }
  private async readReaders(id: string): Promise<Readers> {
    return this.readJson(
      this.readersPath(id),
      { version: READERS_VERSION, readers: {} },
      (v): v is Readers =>
        v?.version === 1 &&
        plainRecord(v.readers) &&
        Object.entries(v.readers).every(
          ([key, item]: [string, any]) =>
            /^agent:.+/.test(key) &&
            item &&
            typeof item.cursor === 'string' &&
            Number.isSafeInteger(item.removedBytes) &&
            item.removedBytes >= 0,
        ),
    );
  }
  private async readState(id: string): Promise<State> {
    const v = await this.readJson(
      this.statePath(id),
      { version: STATE_VERSION },
      (x): x is State =>
        x?.version === 1 &&
        (x.terminalAt === undefined || (typeof x.terminalAt === 'string' && !Number.isNaN(Date.parse(x.terminalAt)))) &&
        (x.capBytes === undefined || (Number.isSafeInteger(x.capBytes) && x.capBytes >= 0 && x.capBytes <= DEFAULT_JOB_OUTPUT_BYTES)) &&
        (x.capGeneration === undefined || (Number.isSafeInteger(x.capGeneration) && x.capGeneration >= 0)),
    );
    return v;
  }
  private async writeReaders(id: string, readers: Readers) {
    await this.writeJson(this.readersPath(id), readers, true);
  }
  private async writeState(id: string, state: State) {
    await this.options.faults?.beforeStateWrite?.();
    await this.writeJson(this.statePath(id), state, false);
  }
  private async readJson<T>(path: string, fallback: T, valid: (v: any) => v is T): Promise<T> {
    try {
      const stat = await lstat(path);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024)
        throw new JobOutputStoreError('Output metadata is unsafe.', 'Unavailable');
      let parsed: unknown;
      try {
        parsed = JSON.parse(await readFile(path, 'utf8'));
      } catch {
        throw new JobOutputStoreError('Output metadata is corrupt.', 'Corrupt');
      }
      if (!valid(parsed))
        throw new JobOutputStoreError('Output metadata has an unsupported schema.', 'Corrupt');
      return parsed;
    } catch (e: any) {
      if (e?.code === 'ENOENT') return fallback;
      throw e;
    }
  }
  private async writeJson(path: string, value: unknown, readers: boolean) {
    const dir = resolve(path, '..');
    await safeDirectory(dir, true);
    const encoded = JSON.stringify(value);
    if (Buffer.byteLength(encoded) > 1024 * 1024)
      throw new JobOutputStoreError('Output metadata exceeds its limit.', 'LimitExceeded');
    const temp = `${path}.tmp-${randomUUID()}`;
    try {
      const file = await open(temp, 'wx');
      try {
        await file.writeFile(encoded);
        await file.sync();
      } finally {
        await file.close();
      }
      if (readers) await this.options.faults?.beforeReadersRename?.();
      await rename(temp, path);
      const directory = await open(dir, 'r');
      try {
        await directory.sync();
      } finally {
        await directory.close();
      }
    } catch (error) {
      try {
        const { unlink } = await import('node:fs/promises');
        await unlink(temp);
      } catch {
        /* temp cleanup is best-effort */
      }
      throw error;
    }
  }
  private serial<T>(work: () => Promise<T>) {
    const result = this.queue.then(work, work);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
  private ready() {
    if (!this.loaded) throw new JobOutputStoreError('Output store is not loaded.', 'Invalid');
  }
}
function limit(value: number | undefined, fallback: number, maximum: number, name: string) {
  const n = value ?? fallback;
  if (!Number.isSafeInteger(n) || n <= 0 || n > maximum)
    throw new JobOutputStoreError(`${name} is outside its supported range.`, 'Invalid');
  return n;
}
function validJob(id: string) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id))
    throw new JobOutputStoreError('Invalid job id.', 'Invalid');
  return id;
}
function session(id: string) {
  if (typeof id !== 'string' || !id || id.length > 512)
    throw new JobOutputStoreError('Invalid reader session id.', 'Invalid');
  return id;
}
async function safeDirectory(path: string, create: boolean) {
  await safeAncestors(path);
  if (create) await mkdir(path, { recursive: true });
  const stat = await lstat(path);
  if (!stat.isDirectory() || stat.isSymbolicLink())
    throw new JobOutputStoreError('Output directory is unsafe.', 'Unavailable');
}
function retainedBytesAfter(m: OutputManifest, offset: number) {
  return m.entries.reduce(
    (n, e) => n + Math.max(0, e.logicalEnd - Math.max(e.logicalStart, offset)),
    0,
  );
}
function missingRanges(m: OutputManifest, offset: number) {
  const ranges: {
    start: number;
    end: number;
  }[] = [];
  let at = offset;
  for (const e of m.entries) {
    if (e.logicalEnd <= at) continue;
    if (e.logicalStart > at) ranges.push({ start: at, end: e.logicalStart });
    at = Math.max(at, e.logicalEnd);
  }
  if (at < m.logicalEnd) ranges.push({ start: at, end: m.logicalEnd });
  return ranges;
}
function logicalAt(entries: readonly OutputEntry[], physicalOffset: number): number {
  let remaining = physicalOffset;
  for (const entry of entries) {
    const length = entry.physicalEnd - entry.physicalStart;
    if (remaining <= length) return entry.logicalStart + remaining;
    remaining -= length;
  }
  return entries.at(-1)!.logicalEnd;
}
function removedBytesAfter(m: OutputManifest, offset: number) {
  return missingRanges(m, offset).reduce((n, x) => n + x.end - x.start, 0);
}
function terminalRanges(m: OutputManifest) {
  if (m.logicalEnd <= 64 * 1024 + 1024 * 1024)
    return m.entries.map((e) => ({ start: e.logicalStart, end: e.logicalEnd }));
  const headEnd = 64 * 1024;
  const tailStart = m.logicalEnd - 1024 * 1024;
  return [
    { start: 0, end: headEnd },
    { start: tailStart, end: m.logicalEnd },
  ];
}
function cursorOffset(cursor: string) {
  return JSON.parse(Buffer.from(cursor.slice(5), 'base64url').toString('utf8')).o as number;
}
function plainRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
async function logicalByte(disk: JobOutputDisk, manifest: OutputManifest, offset: number) {
  const entry = manifest.entries.find((e) => e.logicalStart <= offset && offset < e.logicalEnd);
  return entry
    ? (await disk.readPhysical(entry.physicalStart + offset - entry.logicalStart, 1))[0]
    : undefined;
}
function continuationByte(byte: number) {
  return byte >= 0x80 && byte <= 0xbf;
}
function utf8Width(byte: number) {
  return byte >= 0xc2 && byte <= 0xdf
    ? 2
    : byte >= 0xe0 && byte <= 0xef
      ? 3
      : byte >= 0xf0 && byte <= 0xf4
        ? 4
        : 0;
}
function validUtf8(bytes: Buffer) {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}
function validUtf8Prefix(bytes: Buffer) {
  const lead = bytes[0];
  if (lead === undefined || !utf8Width(lead)) return false;
  for (let index = 1; index < bytes.length; index++)
    if (!continuationByte(bytes[index]!)) return false;
  const second = bytes[1];
  return !(
    second !== undefined &&
    ((lead === 0xe0 && second < 0xa0) ||
      (lead === 0xed && second > 0x9f) ||
      (lead === 0xf0 && second < 0x90) ||
      (lead === 0xf4 && second > 0x8f))
  );
}
async function safeAncestors(path: string) {
  for (let current = resolve(path); ; ) {
    try {
      const stat = await lstat(current);
      if (stat.isSymbolicLink() && current !== '/tmp' && current !== '/var')
        throw new JobOutputStoreError('Output parent path is unsafe.', 'Unavailable');
    } catch (error: any) {
      if (error?.code !== 'ENOENT') throw error;
    }
    const parent = resolve(current, '..');
    if (parent === current) return;
    current = parent;
  }
}
