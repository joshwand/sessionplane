// Bounded file reads for cheap metadata extraction from potentially huge
// transcripts (observed up to 251 MB). Nothing here ever reads a whole file.

import { open } from 'node:fs/promises';

/** A head read, and whether it reached the end of the file. */
export interface HeadRead {
  lines: string[];
  /**
   * True when maxBytes covered the whole file as the open handle saw it. A
   * caller that claims exactness for what it counted must take this, not a
   * separate stat: a transcript sitting just under the window can grow past it
   * between the two calls, and the counts would then describe a prefix while
   * the size said "complete".
   */
  complete: boolean;
}

/** Read up to maxBytes from the start of the file, trimmed to whole lines. */
export async function readHead(path: string, maxBytes: number): Promise<HeadRead> {
  const handle = await open(path, 'r');
  try {
    const stat = await handle.stat();
    const length = Math.min(maxBytes, stat.size);
    const complete = length >= stat.size;
    if (length === 0) return { lines: [], complete };
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, 0);
    const text = buffer.toString('utf8');
    const lines = text.split('\n');
    // Drop a trailing partial line unless we read the whole file.
    if (!complete) lines.pop();
    return { lines: lines.filter((l) => l.length > 0), complete };
  } finally {
    await handle.close();
  }
}

/** readHead without the completeness flag, for callers that only want lines. */
export async function readHeadLines(path: string, maxBytes: number): Promise<string[]> {
  return (await readHead(path, maxBytes)).lines;
}

/** Read up to maxBytes from the end of the file, trimmed to whole lines. */
export async function readTailLines(path: string, maxBytes: number): Promise<string[]> {
  const handle = await open(path, 'r');
  try {
    const stat = await handle.stat();
    const length = Math.min(maxBytes, stat.size);
    if (length === 0) return [];
    const position = stat.size - length;
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, position);
    const text = buffer.toString('utf8');
    const lines = text.split('\n');
    // Drop a leading partial line unless we started at the file's beginning.
    if (position > 0) lines.shift();
    return lines.filter((l) => l.length > 0);
  } finally {
    await handle.close();
  }
}
