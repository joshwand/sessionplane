// Bounded file reads for cheap metadata extraction from potentially huge
// transcripts (observed up to 251 MB). Nothing here ever reads a whole file.

import { open } from 'node:fs/promises';

/** Read up to maxBytes from the start of the file, trimmed to whole lines. */
export async function readHeadLines(path: string, maxBytes: number): Promise<string[]> {
  const handle = await open(path, 'r');
  try {
    const stat = await handle.stat();
    const length = Math.min(maxBytes, stat.size);
    if (length === 0) return [];
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, 0);
    const text = buffer.toString('utf8');
    const lines = text.split('\n');
    // Drop a trailing partial line unless we read the whole file.
    if (length < stat.size) lines.pop();
    return lines.filter((l) => l.length > 0);
  } finally {
    await handle.close();
  }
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
