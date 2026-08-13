// Edit totals summed from the structuredPatch payloads Claude Code writes
// beside file-tool results, plus the bounds that keep the scan off the
// session-list request path.

import { appendFileSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { DiffStatIndex, diffStatOfToolResult } from '../src/diff-stat.js';

const root = mkdtempSync(join(tmpdir(), 'vsagent-diffstat-'));

afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A tool_result user record carrying an Edit's patch, as CC records it. */
function editRecord(filePath: string, added: number, removed: number): object {
  const lines = [
    ...Array.from({ length: removed }, (_unused, i) => `-old ${i}`),
    ...Array.from({ length: added }, (_unused, i) => `+new ${i}`),
    ' context',
  ];
  return {
    type: 'user',
    uuid: `u-${filePath}-${added}-${removed}`,
    parentUuid: null,
    cwd: '/repo',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
    toolUseResult: {
      filePath,
      structuredPatch: [{ oldStart: 1, oldLines: removed, newStart: 1, newLines: added, lines }],
    },
  };
}

function writeTranscript(name: string, records: object[]): string {
  const path = join(root, name);
  writeFileSync(path, records.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return path;
}

function sourceFor(sessionId: string, path: string): {
  sessionId: string;
  transcriptPath: string;
  sizeBytes: number;
  mtimeMs: number;
} {
  const info = statSync(path);
  return { sessionId, transcriptPath: path, sizeBytes: info.size, mtimeMs: info.mtimeMs };
}

describe('diffStatOfToolResult', () => {
  it('counts added and removed patch lines and ignores context lines', () => {
    const result = {
      filePath: '/repo/a.ts',
      structuredPatch: [
        { oldStart: 1, oldLines: 2, newStart: 1, newLines: 3, lines: ['-a', ' b', '+c', '+d'] },
      ],
    };
    expect(diffStatOfToolResult(result)).toEqual({ added: 2, removed: 1, files: 1 });
  });

  it('scores a new file from its content, since a create records an empty patch', () => {
    const result = {
      type: 'create',
      filePath: '/repo/new.ts',
      content: 'one\ntwo\nthree\n',
      originalFile: '',
      structuredPatch: [],
    };
    expect(diffStatOfToolResult(result)).toEqual({ added: 3, removed: 0, files: 1 });
  });

  it('ignores results that are not file edits', () => {
    expect(diffStatOfToolResult({ stdout: 'hello' })).toBeUndefined();
    expect(diffStatOfToolResult('plain text result')).toBeUndefined();
    expect(diffStatOfToolResult(undefined)).toBeUndefined();
  });
});

describe('DiffStatIndex', () => {
  it('aggregates a transcript, counting each file once', async () => {
    const path = writeTranscript('session-a.jsonl', [
      editRecord('/repo/a.ts', 10, 2),
      editRecord('/repo/b.ts', 5, 1),
      editRecord('/repo/a.ts', 3, 0),
    ]);
    const index = new DiffStatIndex();
    expect(await index.compute(sourceFor('a', path))).toEqual({ added: 18, removed: 3, files: 2 });
    index.dispose();
  });

  it('reads only appended bytes when the transcript grows', async () => {
    const path = writeTranscript('session-b.jsonl', [editRecord('/repo/a.ts', 4, 0)]);
    const index = new DiffStatIndex();
    expect(await index.compute(sourceFor('b', path))).toEqual({ added: 4, removed: 0, files: 1 });
    appendFileSync(path, JSON.stringify(editRecord('/repo/c.ts', 6, 3)) + '\n');
    expect(await index.compute(sourceFor('b', path))).toEqual({ added: 10, removed: 3, files: 2 });
    index.dispose();
  });

  it('reports nothing on first ask and the totals once the scan lands', async () => {
    const path = writeTranscript('session-c.jsonl', [editRecord('/repo/a.ts', 7, 1)]);
    const updated: string[] = [];
    const index = new DiffStatIndex({ onUpdate: (sessionId) => updated.push(sessionId) });
    const source = sourceFor('c', path);
    expect(index.get(source)).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(updated).toEqual(['c']);
    expect(index.get(source)).toEqual({ added: 7, removed: 1, files: 1 });
    index.dispose();
  });

  it('skips transcripts past the size ceiling', async () => {
    const path = writeTranscript('session-d.jsonl', [editRecord('/repo/a.ts', 3, 0)]);
    const index = new DiffStatIndex({ maxScanBytes: 10 });
    expect(await index.compute(sourceFor('d', path))).toBeUndefined();
    index.dispose();
  });

  it('skips transcripts idle longer than the recency window', async () => {
    const path = writeTranscript('session-e.jsonl', [editRecord('/repo/a.ts', 3, 0)]);
    const index = new DiffStatIndex({ recentWindowMs: 1 });
    const source = sourceFor('e', path);
    source.mtimeMs = Date.now() - 60_000;
    expect(await index.compute(source)).toBeUndefined();
    index.dispose();
  });

  it('starts over when the transcript is replaced by a shorter one', async () => {
    const path = writeTranscript('session-f.jsonl', [
      editRecord('/repo/a.ts', 9, 4),
      editRecord('/repo/b.ts', 9, 4),
    ]);
    const index = new DiffStatIndex();
    expect(await index.compute(sourceFor('f', path))).toEqual({ added: 18, removed: 8, files: 2 });
    writeTranscript('session-f.jsonl', [editRecord('/repo/a.ts', 1, 1)]);
    expect(await index.compute(sourceFor('f', path))).toEqual({ added: 1, removed: 1, files: 1 });
    index.dispose();
  });
});
