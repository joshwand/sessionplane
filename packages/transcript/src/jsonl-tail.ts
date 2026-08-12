// Incremental JSONL reading for live transcripts and windowed tail loads.
//
// Three pieces:
//  - readWindowBefore: load complete lines ending at a byte offset by scanning
//    backward in blocks (never the whole file) — the paging primitive.
//  - readTailWindow: readWindowBefore anchored at EOF.
//  - JsonlTailReader: byte-offset incremental reader that survives partial
//    trailing lines and detects truncation/rotation via inode+size checks.

import { open, stat } from 'node:fs/promises';

const BLOCK_SIZE = 256 * 1024;
const NEWLINE = 0x0a;
/** Upper bound on how many bytes one backward window scan may pull in. */
export const DEFAULT_WINDOW_MAX_BYTES = 32 * 1024 * 1024;

export interface TailWindow {
  lines: string[];
  /** Byte offset of the first returned line's start. */
  startOffset: number;
  /** Byte offset just past the last complete line (start point for tailing). */
  endOffset: number;
  fileSize: number;
}

/**
 * Read at least `minLines` complete lines from the end of the file (or the
 * whole file if smaller), scanning backward block by block.
 */
export async function readTailWindow(
  path: string,
  minLines: number,
  maxBytes = DEFAULT_WINDOW_MAX_BYTES,
): Promise<TailWindow> {
  return readWindowBefore(path, Infinity, minLines, maxBytes);
}

/**
 * Read at least `minLines` complete lines whose bytes end at or before
 * `endOffset` (clamped to the file size), scanning backward block by block.
 * When the byte just before the effective end is not a newline — a partial
 * trailing line being written, or a cursor that is not a line start — the
 * window ends at the previous newline instead.
 */
export async function readWindowBefore(
  path: string,
  endOffset: number,
  minLines: number,
  maxBytes = DEFAULT_WINDOW_MAX_BYTES,
): Promise<TailWindow> {
  const handle = await open(path, 'r');
  try {
    const fileStat = await handle.stat();
    const size = fileStat.size;
    const bound = Math.min(endOffset, size);
    if (size === 0 || bound <= 0) return { lines: [], startOffset: 0, endOffset: 0, fileSize: size };

    // Find the end of the last complete line at or before `bound`.
    let end = bound;
    {
      const lastByte = Buffer.alloc(1);
      await handle.read(lastByte, 0, 1, bound - 1);
      if (lastByte[0] !== NEWLINE) {
        end = await findLastNewline(handle, bound);
        if (end < 0) return { lines: [], startOffset: 0, endOffset: 0, fileSize: size };
        end += 1; // just past the newline
      }
    }

    let start = end;
    let newlines = 0;
    const chunks: Buffer[] = [];
    while (start > 0 && newlines <= minLines && end - start < maxBytes) {
      const readStart = Math.max(0, start - BLOCK_SIZE);
      const length = start - readStart;
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, readStart);
      chunks.unshift(buffer);
      for (let i = 0; i < length; i++) {
        if (buffer[i] === NEWLINE) newlines += 1;
      }
      start = readStart;
    }

    const buf = Buffer.concat(chunks);
    let startOffset = start;
    let windowBuf = buf;
    if (start > 0) {
      // Drop the leading partial line. All offset arithmetic stays in byte
      // space: decoding first would turn orphan multi-byte UTF-8 sequences at
      // the block boundary into U+FFFD replacements and skew the byte counts.
      const firstNewline = buf.indexOf(NEWLINE);
      if (firstNewline === -1 || firstNewline === buf.length - 1) {
        if (end - start >= maxBytes) {
          // The scan hit maxBytes inside a single line larger than the whole
          // budget. Walk further back to that line's start and return it as a
          // one-line window so paging cursors keep making progress past it.
          // Awaited here so the finally block cannot close the handle first.
          return await readOversizedLine(handle, start, end, size);
        }
        return { lines: [], startOffset: end, endOffset: end, fileSize: size };
      }
      startOffset = start + firstNewline + 1;
      windowBuf = buf.subarray(firstNewline + 1);
    }
    // Trim to the computed end (chunks may extend past it when end < size).
    const spanBytes = end - startOffset;
    if (windowBuf.length > spanBytes) {
      windowBuf = windowBuf.subarray(0, spanBytes);
    }
    const text = windowBuf.toString('utf8');

    const lines = text.split('\n').filter((l) => l.length > 0);
    const excess = lines.length - minLines;
    if (excess > 0) {
      // We over-read; keep exactly the last minLines and advance startOffset.
      const dropped = lines.splice(0, excess);
      for (const line of dropped) startOffset += Buffer.byteLength(line, 'utf8') + 1;
    }
    return { lines, startOffset, endOffset: end, fileSize: size };
  } finally {
    await handle.close();
  }
}

/**
 * Recovery path for a line whose byte length exceeds the backward-scan budget:
 * `blockScanStart` is where the block scan stopped, known to sit inside the
 * line whose terminating newline is at `end - 1`. Locates the line's start by
 * continuing backward past the budget and returns the full line alone, so the
 * caller's next cursor lands before it and earlier content stays reachable.
 */
async function readOversizedLine(
  handle: Awaited<ReturnType<typeof open>>,
  blockScanStart: number,
  end: number,
  size: number,
): Promise<TailWindow> {
  const previousNewline = await findLastNewline(handle, blockScanStart);
  const lineStart = previousNewline + 1; // -1 + 1 = 0 when the line opens the file
  const lineBytes = end - 1 - lineStart; // exclude the terminating newline
  const buffer = Buffer.alloc(lineBytes);
  let filled = 0;
  while (filled < lineBytes) {
    const { bytesRead } = await handle.read(
      buffer,
      filled,
      Math.min(BLOCK_SIZE, lineBytes - filled),
      lineStart + filled,
    );
    if (bytesRead <= 0) break;
    filled += bytesRead;
  }
  return {
    lines: [buffer.toString('utf8')],
    startOffset: lineStart,
    endOffset: end,
    fileSize: size,
  };
}

async function findLastNewline(
  handle: Awaited<ReturnType<typeof open>>,
  size: number,
): Promise<number> {
  let position = size;
  while (position > 0) {
    const readStart = Math.max(0, position - BLOCK_SIZE);
    const length = position - readStart;
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, readStart);
    for (let i = length - 1; i >= 0; i--) {
      if (buffer[i] === NEWLINE) return readStart + i;
    }
    position = readStart;
  }
  return -1;
}

export interface TailReadResult {
  lines: string[];
  /** True when the file shrank or was replaced; caller should rebuild state. */
  reset: boolean;
}

/**
 * Byte-offset incremental reader. Call read() whenever the file may have
 * grown; it returns only complete new lines, holding a trailing partial line
 * in its buffer until the rest arrives.
 */
export class JsonlTailReader {
  private offset: number;
  private partial = '';
  private inode: bigint | undefined;

  constructor(
    readonly path: string,
    startOffset = 0,
  ) {
    this.offset = startOffset;
  }

  get currentOffset(): number {
    return this.offset;
  }

  async read(): Promise<TailReadResult> {
    let fileStat;
    try {
      fileStat = await stat(this.path, { bigint: true });
    } catch {
      return { lines: [], reset: false };
    }

    const inode = fileStat.ino;
    const size = Number(fileStat.size);
    let reset = false;
    if ((this.inode !== undefined && inode !== this.inode) || size < this.offset) {
      // Rotated or truncated: start over from the beginning.
      this.offset = 0;
      this.partial = '';
      reset = true;
    }
    this.inode = inode;
    if (size === this.offset) return { lines: [], reset };

    const handle = await open(this.path, 'r');
    try {
      const lines: string[] = [];
      let buffer = Buffer.alloc(Math.min(BLOCK_SIZE, size - this.offset));
      while (this.offset < size) {
        const length = Math.min(buffer.length, size - this.offset);
        const { bytesRead } = await handle.read(buffer, 0, length, this.offset);
        if (bytesRead <= 0) break;
        this.offset += bytesRead;
        this.partial += buffer.subarray(0, bytesRead).toString('utf8');
        let newlineIndex = this.partial.indexOf('\n');
        while (newlineIndex !== -1) {
          const line = this.partial.slice(0, newlineIndex);
          if (line.length > 0) lines.push(line);
          this.partial = this.partial.slice(newlineIndex + 1);
          newlineIndex = this.partial.indexOf('\n');
        }
      }
      return { lines, reset };
    } finally {
      await handle.close();
    }
  }
}
