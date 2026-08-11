// Incremental JSONL reading for live transcripts and windowed tail loads.
//
// Two pieces:
//  - readTailWindow: load the last complete lines of a huge file by scanning
//    backward in blocks from EOF (never the whole file).
//  - JsonlTailReader: byte-offset incremental reader that survives partial
//    trailing lines and detects truncation/rotation via inode+size checks.

import { open, stat } from 'node:fs/promises';

const BLOCK_SIZE = 256 * 1024;
const NEWLINE = 0x0a;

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
  maxBytes = 32 * 1024 * 1024,
): Promise<TailWindow> {
  const handle = await open(path, 'r');
  try {
    const fileStat = await handle.stat();
    const size = fileStat.size;
    if (size === 0) return { lines: [], startOffset: 0, endOffset: 0, fileSize: 0 };

    // Find the end of the last complete line: if the file doesn't end with \n,
    // there is a partial line being written; exclude it.
    let end = size;
    {
      const lastByte = Buffer.alloc(1);
      await handle.read(lastByte, 0, 1, size - 1);
      if (lastByte[0] !== NEWLINE) {
        end = await findLastNewline(handle, size);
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

    let text = Buffer.concat(chunks).toString('utf8');
    let startOffset = start;
    if (start > 0) {
      // Drop the leading partial line.
      const firstNewline = text.indexOf('\n');
      if (firstNewline === -1) {
        return { lines: [], startOffset: end, endOffset: end, fileSize: size };
      }
      startOffset = start + Buffer.byteLength(text.slice(0, firstNewline + 1), 'utf8');
      text = text.slice(firstNewline + 1);
    }
    // Trim to the computed end (chunks may extend past it when end < size).
    const spanBytes = end - startOffset;
    const textBuffer = Buffer.from(text, 'utf8');
    if (textBuffer.length > spanBytes) {
      text = textBuffer.subarray(0, spanBytes).toString('utf8');
    }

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
