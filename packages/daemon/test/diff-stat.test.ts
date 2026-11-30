// Edit totals summed from the structuredPatch payloads Claude Code writes
// beside file-tool results, plus the bounds that keep the scan off the
// session-list request path.

import { appendFileSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { DiffStatIndex, diffStatOfToolResult } from '../src/diff-stat.js';

const root = mkdtempSync(join(tmpdir(), 'sessionplane-diffstat-'));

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

/**
 * Wait for a background scan to land. The index drains its queue on its own
 * schedule, so the test waits on the state it needs rather than on a duration
 * that a loaded machine can overrun.
 */
async function until(check: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!check() && Date.now() - start < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  expect(check()).toBe(true);
}

/** Give every already-queued scan a chance to run, so "nothing more happened" means it. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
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
    await until(() => updated.length === 1);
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

  it('stops serving totals once the session ages out of the recency window', async () => {
    // The index promises numbers for recently active transcripts. Serving a
    // cached entry past that window made what a client sees depend on whether
    // this daemon process happened to scan the session while it was fresh.
    const path = writeTranscript('session-g.jsonl', [editRecord('/repo/a.ts', 8, 2)]);
    const index = new DiffStatIndex({ recentWindowMs: 60_000 });
    const fresh = sourceFor('g', path);
    expect(await index.compute(fresh)).toEqual({ added: 8, removed: 2, files: 1 });
    expect(index.get(fresh)).toEqual({ added: 8, removed: 2, files: 1 });

    const aged = { ...fresh, mtimeMs: Date.now() - 10 * 60_000 };
    expect(index.get(aged)).toBeUndefined();
    index.dispose();
  });

  it('follows a session whose transcript moved to a new path', async () => {
    // Relocation is a real state here: a fork lands next to its source rather
    // than in the directory the project cwd mangles to. The reader was built
    // once at entry creation, so the old path's numbers stuck forever.
    const oldPath = writeTranscript('session-h-old.jsonl', [editRecord('/repo/a.ts', 9, 4)]);
    const index = new DiffStatIndex();
    expect(await index.compute(sourceFor('h', oldPath))).toEqual({ added: 9, removed: 4, files: 1 });

    const newPath = writeTranscript('session-h-new.jsonl', [
      editRecord('/repo/a.ts', 1, 0),
      editRecord('/repo/b.ts', 2, 0),
    ]);
    expect(await index.compute(sourceFor('h', newPath))).toEqual({
      added: 3,
      removed: 0,
      files: 2,
    });
    index.dispose();
  });

  it('does not reschedule a scan of a path that cannot be read', async () => {
    // A dead path used to schedule a stat+open on every sessions.list forever,
    // because scannedBytes never caught up with the source size.
    const missing = join(root, 'session-i-missing.jsonl');
    const index = new DiffStatIndex();
    const source = { sessionId: 'i', transcriptPath: missing, sizeBytes: 400, mtimeMs: Date.now() };
    expect(index.get(source)).toBeUndefined();
    await until(() => index.scanAttempts === 1);

    for (let i = 0; i < 5; i++) expect(index.get(source)).toBeUndefined();
    await settle();
    expect(index.scanAttempts).toBe(1);

    // A file that changed size is worth another look.
    expect(index.get({ ...source, sizeBytes: 900 })).toBeUndefined();
    await until(() => index.scanAttempts === 2);
    index.dispose();
  });

  it('rescans a file that comes back at the same size after a failed read', async () => {
    // A transient failure — EMFILE, a permission blip, a file moved while a
    // project is relocated — used to poison the entry for the life of the
    // daemon: the attempt recorded the size it never managed to read, so the
    // entry looked current forever and the session lost its diff stat until
    // the file changed size or the process restarted.
    const path = join(root, 'session-j.jsonl');
    const records = [editRecord('/repo/a.ts', 2, 1)];
    const present = writeTranscript('session-j.jsonl', records);
    const source = sourceFor('j', present);
    rmSync(path);

    // The backoff is measured on an injected clock, so whether the window has
    // passed is the test's decision rather than a race with the wall.
    const RETRY_MS = 20;
    let clockMs = Date.now();
    const index = new DiffStatIndex({ failedRetryMs: RETRY_MS, now: () => clockMs });
    expect(await index.compute(source)).toBeUndefined();
    // Still gone, and still inside the backoff: no second stat+open.
    const attemptsAfterFailure = index.scanAttempts;
    for (let i = 0; i < 5; i++) expect(index.get(source)).toBeUndefined();
    await settle();
    expect(index.scanAttempts).toBe(attemptsAfterFailure);

    // The file is back, unchanged, at exactly the size the failed attempt saw.
    writeTranscript('session-j.jsonl', records);
    expect(sourceFor('j', path).sizeBytes).toBe(source.sizeBytes);
    clockMs += RETRY_MS;
    expect(index.get(source)).toBeUndefined();
    // scanAttempts counts a scan as it starts, so the totals landing is what
    // says the retry actually read the file.
    await until(() => index.get(source) !== undefined);
    expect(index.scanAttempts).toBeGreaterThan(attemptsAfterFailure);
    expect(index.get(source)).toEqual({ added: 2, removed: 1, files: 1 });
    index.dispose();
  });
});
