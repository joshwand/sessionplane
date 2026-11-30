import { appendFileSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { JsonlTailReader, readTailWindow, readWindowBefore } from '../src/jsonl-tail.js';

const dir = mkdtempSync(join(tmpdir(), 'sessionplane-tail-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function line(i: number, pad = 0): string {
  return JSON.stringify({ type: 'user', uuid: `u${i}`, n: i, pad: 'x'.repeat(pad) });
}

describe('readTailWindow', () => {
  it('returns the last N complete lines with correct offsets', async () => {
    const path = join(dir, 'small.jsonl');
    const lines = Array.from({ length: 100 }, (_, i) => line(i));
    writeFileSync(path, lines.join('\n') + '\n');

    const window = await readTailWindow(path, 10);
    expect(window.lines.length).toBe(10);
    expect(window.lines[9]).toBe(lines[99]);
    expect(window.lines[0]).toBe(lines[90]);

    // startOffset must land exactly on a line start.
    const reader = new JsonlTailReader(path, window.startOffset);
    const { lines: reread } = await reader.read();
    expect(reread).toEqual(window.lines);
  });

  it('excludes a partial trailing line being written', async () => {
    const path = join(dir, 'partial.jsonl');
    writeFileSync(path, line(1) + '\n' + line(2) + '\n' + '{"type":"user","uuid":"tr');
    const window = await readTailWindow(path, 10);
    expect(window.lines.length).toBe(2);
    expect(window.endOffset).toBeLessThan(window.fileSize);
  });

  it('handles an empty file and a file with only a partial line', async () => {
    const empty = join(dir, 'empty.jsonl');
    writeFileSync(empty, '');
    expect((await readTailWindow(empty, 5)).lines).toEqual([]);

    const onlyPartial = join(dir, 'only-partial.jsonl');
    writeFileSync(onlyPartial, '{"unterminated');
    expect((await readTailWindow(onlyPartial, 5)).lines).toEqual([]);
  });

  it('loads the tail of a ~300MB file quickly', async () => {
    const path = join(dir, 'huge.jsonl');
    // ~3KB per line * 100_000 lines ≈ 300MB, written in chunks.
    const chunkLines: string[] = [];
    for (let i = 0; i < 1000; i++) chunkLines.push(line(i, 3000));
    const chunk = chunkLines.join('\n') + '\n';
    for (let c = 0; c < 100; c++) appendFileSync(path, chunk);

    const started = Date.now();
    const window = await readTailWindow(path, 200);
    const elapsed = Date.now() - started;
    expect(window.lines.length).toBe(200);
    expect(elapsed).toBeLessThan(500);
  }, 120_000);
});

describe('readWindowBefore', () => {
  const lines = Array.from({ length: 30 }, (_, i) => line(i));
  const content = lines.join('\n') + '\n';
  const path = join(dir, 'window.jsonl');
  writeFileSync(path, content);
  const byteLength = (l: string): number => Buffer.byteLength(l, 'utf8') + 1;

  it('ends at a line-start cursor and returns the lines just before it', async () => {
    // Cursor at the start of line 20 (== end of line 19).
    const cursor = lines.slice(0, 20).reduce((n, l) => n + byteLength(l), 0);
    const window = await readWindowBefore(path, cursor, 5);
    expect(window.lines).toEqual(lines.slice(15, 20));
    expect(window.endOffset).toBe(cursor);
    // startOffset is the byte offset of the first returned line.
    expect(window.startOffset).toBe(lines.slice(0, 15).reduce((n, l) => n + byteLength(l), 0));
  });

  it('backs up to the previous newline for a mid-line cursor', async () => {
    const startOfLine10 = lines.slice(0, 10).reduce((n, l) => n + byteLength(l), 0);
    const window = await readWindowBefore(path, startOfLine10 + 3, 4);
    expect(window.lines).toEqual(lines.slice(6, 10));
    expect(window.endOffset).toBe(startOfLine10);
  });

  it('clamps a cursor past EOF to the file size', async () => {
    const window = await readWindowBefore(path, Number.MAX_SAFE_INTEGER, 5);
    const tail = await readTailWindow(path, 5);
    expect(window).toEqual(tail);
  });

  it('returns an empty window for cursor 0', async () => {
    const window = await readWindowBefore(path, 0, 5);
    expect(window.lines).toEqual([]);
  });

  it('pages backward to offset 0 and reconstructs the whole file', async () => {
    const pages: string[][] = [];
    let cursor = Infinity;
    for (let guard = 0; guard < 100; guard++) {
      const window = await readWindowBefore(path, cursor, 7);
      if (window.lines.length === 0) break;
      pages.push(window.lines);
      if (window.startOffset === 0) break;
      cursor = window.startOffset;
    }
    expect(pages[pages.length - 1]).toBeDefined();
    expect(pages.reverse().flat()).toEqual(lines);
  });
});

/** Matches BLOCK_SIZE in src/jsonl-tail.ts: the backward-scan read granularity. */
const BLOCK_SIZE = 256 * 1024;

describe('readWindowBefore UTF-8 block boundaries', () => {
  it('keeps the last line intact when a block boundary splits a multi-byte character', async () => {
    const path = join(dir, 'emoji-boundary.jsonl');
    const filler = 'f'.repeat(10);
    // 280000 bytes of 4-byte emoji: the block boundary measured back from EOF
    // lands inside this line, between the bytes of one emoji.
    const emojiLine = '😀'.repeat(70_000);
    const tailLines = [
      'y'.repeat(100),
      'y'.repeat(100),
      'y'.repeat(100),
      'y'.repeat(100),
      'tail-😀😀-end',
    ];
    const content = [filler, emojiLine, ...tailLines].join('\n') + '\n';
    writeFileSync(path, content);

    const size = Buffer.byteLength(content, 'utf8');
    const emojiLineStart = Buffer.byteLength(filler, 'utf8') + 1;
    const boundary = size - BLOCK_SIZE;
    // The construction must actually put the boundary mid-emoji (not on a
    // character boundary) inside the emoji line, or the test proves nothing.
    expect(boundary).toBeGreaterThan(emojiLineStart);
    expect((boundary - emojiLineStart) % 4).not.toBe(0);

    const window = await readWindowBefore(path, size, tailLines.length);
    expect(window.lines).toEqual(tailLines);
    expect(window.lines[window.lines.length - 1]).toBe('tail-😀😀-end');
    expect(window.startOffset).toBe(emojiLineStart + Buffer.byteLength(emojiLine, 'utf8') + 1);
  });
});

describe('readWindowBefore oversized lines', () => {
  it('walks past a line larger than maxBytes; earlier content stays reachable', async () => {
    const path = join(dir, 'oversized.jsonl');
    const early = ['alpha-1', 'alpha-2', 'alpha-3'];
    // One line larger than the whole scan budget (maxBytes == one block).
    const giant = 'g'.repeat(300_000);
    const late = ['omega-1', 'omega-2', 'omega-3'];
    const allLines = [...early, giant, ...late];
    writeFileSync(path, allLines.join('\n') + '\n');
    const giantStart = early.reduce((n, l) => n + Buffer.byteLength(l, 'utf8') + 1, 0);

    const maxBytes = BLOCK_SIZE;
    const pages: string[][] = [];
    let sawGiantPage = false;
    let cursor = Infinity;
    for (let guard = 0; guard < 20; guard++) {
      const window = await readWindowBefore(path, cursor, 2, maxBytes);
      expect(window.lines.length).toBeGreaterThan(0);
      if (window.lines.length === 1 && window.lines[0] === giant) {
        sawGiantPage = true;
        expect(window.startOffset).toBe(giantStart);
      }
      pages.push(window.lines);
      if (window.startOffset === 0) break;
      // Every page must make progress; a stalled cursor strands earlier content.
      expect(window.startOffset).toBeLessThan(
        cursor === Infinity ? Number.MAX_SAFE_INTEGER : cursor,
      );
      cursor = window.startOffset;
    }

    expect(sawGiantPage).toBe(true);
    expect(pages.reverse().flat()).toEqual(allLines);
  });
});

describe('JsonlTailReader', () => {
  it('delivers appended lines incrementally and holds partial lines', async () => {
    const path = join(dir, 'grow.jsonl');
    writeFileSync(path, line(1) + '\n');
    const reader = new JsonlTailReader(path);

    expect((await reader.read()).lines).toEqual([line(1)]);
    expect((await reader.read()).lines).toEqual([]);

    // Append a line in two pieces: nothing surfaces until the newline arrives.
    const l2 = line(2);
    appendFileSync(path, l2.slice(0, 10));
    expect((await reader.read()).lines).toEqual([]);
    appendFileSync(path, l2.slice(10) + '\n');
    expect((await reader.read()).lines).toEqual([l2]);
  });

  it('detects truncation and resets', async () => {
    const path = join(dir, 'shrink.jsonl');
    writeFileSync(path, line(1) + '\n' + line(2) + '\n');
    const reader = new JsonlTailReader(path);
    await reader.read();

    truncateSync(path, 0);
    appendFileSync(path, line(3) + '\n');
    const result = await reader.read();
    expect(result.reset).toBe(true);
    expect(result.lines).toEqual([line(3)]);
  });
});
