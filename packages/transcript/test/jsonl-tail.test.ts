import { appendFileSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { JsonlTailReader, readTailWindow } from '../src/jsonl-tail.js';

const dir = mkdtempSync(join(tmpdir(), 'vsagent-tail-'));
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
