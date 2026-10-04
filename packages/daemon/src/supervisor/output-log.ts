/**
 * Segmented, size-bounded output log.
 *
 * On-disk layout: the log is a sequence of segment files in the supervisor
 * directory named `output-<start>.seg`, where `<start>` is the segment's first
 * absolute byte offset as 16 zero-padded decimal digits.  Segments are
 * contiguous: each starts where the previous one ends.  A segment holds whole
 * records only (see protocol.ts for the record layout), so no record straddles
 * two segments.  Offsets are absolute positions in the logical stream and never
 * change when old segments are deleted.
 *
 * Retention rule (all sizes in bytes):
 *   - The newest segment is rolled when appending a record would take it past
 *     `segmentBytes` (a record larger than that gets a segment of its own).
 *   - The newest segment is never deleted.
 *   - Soft cap: while the total size of all segments exceeds `maxLogBytes`, the
 *     oldest segment is deleted if it lies entirely below the protected offset.
 *     The protected offset is the last offset the attached client acknowledged,
 *     and it is remembered after the client detaches so a reattaching client
 *     finds its data.  Before any client has attached since the supervisor
 *     started it is 0, which protects everything.
 *   - Replay pins: a replay in progress pins the offset it has read up to.  The
 *     soft cap never deletes a segment that ends above the lowest pin, so a replay
 *     is never cut off by an acknowledgement that runs ahead of it.
 *   - Hard cap: while the total exceeds `hardMaxLogBytes`, the oldest segment is
 *     deleted regardless of acknowledgements and pins, so disk use stays bounded
 *     even if a replaying client stalls; a replay that loses its position this way
 *     is notified through its pin's `onRemoved` callback and aborted by its owner.
 * Trimming runs when the log is opened, after every append, and after an
 * acknowledgement advances the protected offset, so the total never exceeds a cap except by the newest
 * segment alone.  A legacy single-file `output.log` is renamed to the segment starting
 * at offset 0 when no segments exist; if both exist, construction fails rather than
 * leaving the legacy data unread.
 */
import { closeSync, existsSync, fstatSync, ftruncateSync, openSync, readdirSync, readSync, renameSync, rmSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { LOG_RECORD_HEADER_BYTES, encodeLogRecord, type OutputStream } from './protocol.js';

/** Name of the single-file log written before segmentation; migrated on startup. */
export const LEGACY_OUTPUT_LOG_FILE = 'output.log';
const SEGMENT_PATTERN = /^output-(\d{16})\.seg$/;
const SEGMENT_OFFSET_DIGITS = 16;
const FILE_MODE = 0o600;

/** Default size at which the newest segment is rolled. */
export const DEFAULT_SEGMENT_BYTES = 8 * 1024 * 1024;
/** Default soft cap on the total log size; acknowledged data beyond it is deleted. */
export const DEFAULT_MAX_LOG_BYTES = 64 * 1024 * 1024;
/** Default hard cap on the total log size; enforced even for unacknowledged data. */
export const DEFAULT_HARD_MAX_LOG_BYTES = 256 * 1024 * 1024;

export interface LogRetention {
  segmentBytes?: number;
  maxLogBytes?: number;
  hardMaxLogBytes?: number;
}

export function checkRetention(retention: LogRetention): void {
  const { segmentBytes, maxLogBytes, hardMaxLogBytes } = retention;
  for (const [name, value] of Object.entries({ segmentBytes, maxLogBytes, hardMaxLogBytes })) {
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 1)) throw new Error(`${name} must be a positive integer; got ${value}.`);
  }
  const soft = maxLogBytes ?? DEFAULT_MAX_LOG_BYTES;
  if ((hardMaxLogBytes ?? DEFAULT_HARD_MAX_LOG_BYTES) < soft) {
    throw new Error('hardMaxLogBytes must not be smaller than maxLogBytes.');
  }
  if ((segmentBytes ?? DEFAULT_SEGMENT_BYTES) > soft) {
    throw new Error('segmentBytes must not be larger than maxLogBytes.');
  }
}

/** Filesystem write used for appends; replaceable so write failures can be simulated. */
export interface OutputLogIo {
  write: (fd: number, buffer: Buffer, offset: number, length: number) => number;
  /** Removes a partial record after a failed write; defaults to ftruncateSync. */
  truncate?: (fd: number, length: number) => void;
}

/** A replay's claim on the log; see the retention rule above. */
export interface ReplayPin {
  offset: number;
  release(): void;
  /** Called when trimming deleted the byte at `offset` (the hard cap removed the unread range). */
  onRemoved: (() => void) | undefined;
}

interface Segment { start: number; end: number; path: string; }

function segmentPath(directory: string, start: number): string {
  return join(directory, `output-${String(start).padStart(SEGMENT_OFFSET_DIGITS, '0')}.seg`);
}

export class OutputLog {
  private readonly segments: Segment[] = [];
  private fd = -1;
  /** Start offsets of every retained record, ascending; the valid replay positions besides `size`. */
  private boundaries: number[] = [];
  private protectedOffset = 0;
  private closed = false;
  /** Set when an append left the log in an unknown state; every later append throws it. */
  private failure: Error | undefined;
  private readonly pins = new Set<ReplayPin>();
  private readonly segmentBytes: number;
  private readonly maxLogBytes: number;
  private readonly hardMaxLogBytes: number;

  constructor(private readonly directory: string, retention: LogRetention = {}, private readonly io: OutputLogIo = { write: writeSync }) {
    checkRetention(retention);
    this.segmentBytes = retention.segmentBytes ?? DEFAULT_SEGMENT_BYTES;
    this.maxLogBytes = retention.maxLogBytes ?? DEFAULT_MAX_LOG_BYTES;
    this.hardMaxLogBytes = retention.hardMaxLogBytes ?? DEFAULT_HARD_MAX_LOG_BYTES;
    const starts = this.discover();
    if (starts.length === 0) starts.push(0);
    try {
      this.recover(starts);
    } catch (error) {
      if (this.fd >= 0) closeSync(this.fd);
      throw error;
    }
    this.trim();
  }

  /** Offset of the first retained byte; replay cannot start below it. */
  get earliestOffset(): number { return this.segments[0]!.start; }
  /** Offset one past the last byte; the next record's offset. */
  get size(): number { return this.segments[this.segments.length - 1]!.end; }
  get totalBytes(): number { return this.size - this.earliestOffset; }
  get segmentCount(): number { return this.segments.length; }
  get acknowledgedOffset(): number { return this.protectedOffset; }

  private discover(): number[] {
    const found = (): number[] => readdirSync(this.directory)
      .map((name) => SEGMENT_PATTERN.exec(name)?.[1])
      .filter((digits): digits is string => digits !== undefined)
      .map(Number)
      .sort((a, b) => a - b);
    const starts = found();
    const legacy = join(this.directory, LEGACY_OUTPUT_LOG_FILE);
    if (!existsSync(legacy)) return starts;
    if (starts.length > 0) {
      throw new Error(`Both the legacy ${legacy} and segment files exist in ${this.directory}; remove or archive the legacy file to avoid losing its output.`);
    }
    renameSync(legacy, segmentPath(this.directory, 0));
    return found();
  }

  /** Indexes whole records in every segment, truncates a torn tail of the newest, and opens it for append. */
  private recover(starts: number[]): void {
    starts.forEach((start, index) => {
      const path = segmentPath(this.directory, start);
      const newest = index === starts.length - 1;
      const previous = this.segments[this.segments.length - 1];
      if (previous && previous.end !== start) {
        throw new Error(`Output log segment ${path} does not continue the previous segment (expected offset ${previous.end}).`);
      }
      const fd = openSync(path, newest ? 'a+' : 'r', FILE_MODE);
      let length: number;
      try {
        length = this.indexSegment(fd, start, fstatSync(fd).size, newest);
      } catch (error) { closeSync(fd); throw error; }
      this.segments.push({ start, end: start + length, path });
      if (newest) this.fd = fd; else closeSync(fd);
    });
  }

  /** Returns the byte length of the valid prefix of the segment file. */
  private indexSegment(fd: number, start: number, fileSize: number, newest: boolean): number {
    const header = Buffer.alloc(LOG_RECORD_HEADER_BYTES);
    let position = 0;
    while (position + LOG_RECORD_HEADER_BYTES <= fileSize) {
      readSync(fd, header, 0, LOG_RECORD_HEADER_BYTES, position);
      const end = position + LOG_RECORD_HEADER_BYTES + header.readUInt32BE(1);
      if (end > fileSize) break;
      this.boundaries.push(start + position);
      position = end;
    }
    if (position < fileSize) {
      if (!newest) throw new Error('An output log segment other than the newest is truncated.');
      ftruncateSync(fd, position);
    }
    return position;
  }

  isBoundary(offset: number): boolean {
    if (offset === this.size) return true;
    let low = 0;
    let high = this.boundaries.length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const value = this.boundaries[mid]!;
      if (value === offset) return true;
      if (value < offset) low = mid + 1; else high = mid - 1;
    }
    return false;
  }

  append(stream: OutputStream, data: Buffer): number {
    if (this.failure) throw new Error(`Output log is unusable after an earlier failure: ${this.failure.message}`);
    const record = encodeLogRecord(stream, data);
    const active = this.segments[this.segments.length - 1]!;
    if (active.end > active.start && active.end - active.start + record.length > this.segmentBytes) this.roll();
    const segment = this.segments[this.segments.length - 1]!;
    const offset = segment.end;
    try {
      let written = 0;
      while (written < record.length) written += this.io.write(this.fd, record, written, record.length - written);
    } catch (error) {
      // A partial write must not leave bytes past the segment's end; they would corrupt the next record.
      try {
        (this.io.truncate ?? ftruncateSync)(this.fd, offset - segment.start);
      } catch (truncateError) {
        // The file may now hold bytes the index does not account for, so no further append is safe.
        this.failure = error instanceof Error ? error : new Error(String(error));
        throw new Error(`Output log write failed (${this.failure.message}) and the partial record could not be removed (${truncateError instanceof Error ? truncateError.message : String(truncateError)}).`);
      }
      throw error;
    }
    this.boundaries.push(offset);
    segment.end += record.length;
    this.trim();
    return offset;
  }

  private roll(): void {
    const start = this.size;
    const path = segmentPath(this.directory, start);
    const fd = openSync(path, 'a+', FILE_MODE);
    closeSync(this.fd);
    this.fd = fd;
    this.segments.push({ start, end: start, path });
  }

  /** Raises the protected offset to a client's acknowledged offset (a record boundary) and applies retention. */
  acknowledge(offset: number): void {
    if (offset > this.protectedOffset) this.protectedOffset = offset;
    this.trim();
  }

  /** Sets the protected offset outright; used when a client attaches and states its position. */
  setAcknowledged(offset: number): void {
    this.protectedOffset = offset;
    this.trim();
  }

  /** Pins a replay at `offset`; the caller advances `pin.offset` as it reads and must release the pin. */
  pinReplay(offset: number, onRemoved?: () => void): ReplayPin {
    const pin: ReplayPin = { offset, onRemoved, release: () => { this.pins.delete(pin); this.trim(); } };
    this.pins.add(pin);
    return pin;
  }

  private trim(): void {
    if (this.closed) return;
    let softLimit = this.protectedOffset;
    for (const pin of this.pins) softLimit = Math.min(softLimit, pin.offset);
    while (this.segments.length > 1) {
      const oldest = this.segments[0]!;
      const total = this.totalBytes;
      const overHard = total > this.hardMaxLogBytes;
      const overSoft = total > this.maxLogBytes && oldest.end <= softLimit;
      if (!overHard && !overSoft) break;
      this.segments.shift();
      rmSync(oldest.path, { force: true });
      const keepFrom = this.boundaries.findIndex((value) => value >= oldest.end);
      this.boundaries = keepFrom < 0 ? [] : this.boundaries.slice(keepFrom);
    }
    const lost = [...this.pins].filter((pin) => pin.offset < this.earliestOffset);
    for (const pin of lost) pin.onRemoved?.();
  }

  /** Reads up to `length` bytes starting at `offset`, never crossing the end of the segment that holds it. */
  read(offset: number, length: number): Buffer {
    const segment = this.segments.find((s) => offset >= s.start && offset < s.end);
    if (!segment) return Buffer.alloc(0);
    const count = Math.min(length, segment.end - offset);
    const buffer = Buffer.alloc(count);
    const fd = openSync(segment.path, 'r');
    try {
      const read = readSync(fd, buffer, 0, count, offset - segment.start);
      return buffer.subarray(0, read);
    } finally { closeSync(fd); }
  }

  close(): void {
    this.closed = true;
    try { closeSync(this.fd); } catch { /* already closed */ }
  }
}
