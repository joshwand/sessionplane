import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { JobOutputStore } from '../src/job-output-store.js';

async function store(options: ConstructorParameters<typeof JobOutputStore>[1] = {}) {
  const home = await mkdtemp(join(tmpdir(), 'sessionplane-output-regressions-'));
  const value = new JobOutputStore(home, options);
  await value.load();
  return { home, value };
}

function cursorAt(cursor: string, offset: number) {
  const body = JSON.parse(Buffer.from(cursor.slice(5), 'base64url').toString('utf8'));
  body.o = offset;
  return `joc1.${Buffer.from(JSON.stringify(body)).toString('base64url')}`;
}

function offset(cursor: string) {
  return JSON.parse(Buffer.from(cursor.slice(5), 'base64url').toString('utf8')).o as number;
}

describe('JobOutputStore regressions', () => {
  it('allows exactly one simultaneous CAS acknowledgement from the same prior watermark', async () => {
    const { value } = await store();
    const end = await value.append('job', 'stdout', Buffer.from('hello'));
    const start = (await value.readOutput({ jobId: 'job' })).start;
    const results = await Promise.allSettled([
      value.ackAgent({ jobId: 'job', sessionId: 'reader', through: end, expectedPrevious: start }),
      value.ackAgent({ jobId: 'job', sessionId: 'reader', through: end, expectedPrevious: start }),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected').map(result => (result as PromiseRejectedResult).reason.code)).toEqual(['CursorConflict']);
  });

  it('moves one reader watermark without changing retained bytes or another reader unread bytes', async () => {
    const { value } = await store();
    const end = await value.append('job', 'stdout', Buffer.from('hello'));
    const start = (await value.readOutput({ jobId: 'job' })).start;
    const before = await value.projection('job', 'other');
    await value.ackAgent({ jobId: 'job', sessionId: 'reader', through: end, expectedPrevious: start });
    expect(await value.projection('job', 'reader')).toMatchObject({ retainedBytes: 5, unreadBytes: 0 });
    expect(await value.projection('job', 'other')).toMatchObject({ retainedBytes: before.retainedBytes, unreadBytes: before.unreadBytes });
  });

  it('captures queued read and acknowledgement requests before callers mutate them', async () => {
    const { value } = await store();
    const end = await value.append('job', 'stdout', Buffer.from('first'));
    const start = (await value.readOutput({ jobId: 'job' })).start;
    const readRequest = { jobId: 'job', maxBytes: 5 };
    const read = value.readOutput(readRequest);
    readRequest.maxBytes = 1;
    const ackRequest = { jobId: 'job', sessionId: 'reader', through: end, expectedPrevious: start };
    const ack = value.ackAgent(ackRequest);
    ackRequest.sessionId = 'mutated';
    await expect(read).resolves.toMatchObject({ chunks: [expect.objectContaining({ text: 'first' })] });
    await expect(ack).resolves.toBe(end);
    expect((await value.projection('job', 'reader')).unreadBytes).toBe(0);
    expect((await value.projection('job', 'mutated')).unreadBytes).toBe(5);
  });

  it('keeps the previous watermark and cleans temporary readers metadata after a failed rename', async () => {
    const { home, value } = await store();
    const end = await value.append('job', 'stdout', Buffer.from('hello'));
    const start = (await value.readOutput({ jobId: 'job' })).start;
    (value as any).options.faults = { beforeReadersRename: () => { throw new Error('rename failed'); } };
    await expect(value.ackAgent({ jobId: 'job', sessionId: 'reader', through: end, expectedPrevious: start })).rejects.toThrow('rename failed');
    expect(await value.projection('job', 'reader')).toMatchObject({ readerCursor: start, unreadBytes: 5 });
    expect((await readdir(join(home, 'jobs', 'job'))).filter(name => name.startsWith('readers.json.tmp-'))).toEqual([]);
  });

  it('rejects future and corrupt readers schemas without changing the metadata file', async () => {
    const { home, value } = await store();
    await value.append('job', 'stdout', Buffer.from('x'));
    const path = join(home, 'jobs', 'job', 'readers.json');
    for (const contents of ['{"version":2,"readers":{}}', '{bad json']) {
      await writeFile(path, contents);
      await expect(value.projection('job', 'reader')).rejects.toMatchObject({ code: 'Corrupt' });
      expect(await readFile(path, 'utf8')).toBe(contents);
    }
  });

  // Large retained-output fixtures persist many chunks and their metadata durably.
  it('retains terminal head and tail across a middle gap with bounded pagination', async () => {
    const { value } = await store();
    const head = Buffer.alloc(64 * 1024, 'H');
    const middle = Buffer.alloc(128 * 1024, 'M');
    const tail = Buffer.alloc(1024 * 1024, 'T');
    const end = await value.append('job', 'stdout', Buffer.concat([head, middle, tail]));
    await value.setTerminal('job');

    const first = await value.readOutput({ jobId: 'job', maxBytes: 64 * 1024 });
    expect(first).toMatchObject({ truncated: true, hasMore: true });
    expect(first.chunks.map(chunk => chunk.text).join('')).toBe(head.toString());
    const acrossGap = await value.readOutput({ jobId: 'job', after: first.end, maxBytes: 64 * 1024 });
    expect(acrossGap).toMatchObject({ truncated: true, hasMore: true });
    expect(acrossGap.chunks.map(chunk => chunk.text).join('')).toBe(Buffer.alloc(64 * 1024, 'T').toString());

    let cursor = acrossGap.end;
    let collected = acrossGap.chunks.map(chunk => chunk.text).join('');
    while (cursor !== end) {
      const page = await value.readOutput({ jobId: 'job', after: cursor, maxBytes: 64 * 1024 });
      expect(Buffer.byteLength(page.chunks.map(chunk => chunk.text).join(''))).toBeLessThanOrEqual(64 * 1024);
      collected += page.chunks.map(chunk => chunk.text).join('');
      cursor = page.end;
    }
    expect(collected).toBe(tail.toString());
  }, 30_000);

  it('trims persisted terminal output during restart loading', async () => {
    const { home, value } = await store();
    const head = Buffer.alloc(64 * 1024, 'H');
    const middle = Buffer.alloc(128 * 1024, 'M');
    const tail = Buffer.alloc(1024 * 1024, 'T');
    const end = await value.append('job', 'stdout', Buffer.concat([head, middle, tail]));
    await writeFile(join(home, 'jobs', 'job', 'output-state.json'), JSON.stringify({ version: 1, terminalAt: new Date().toISOString() }));
    const restarted = new JobOutputStore(home);
    await restarted.load();
    const first = await restarted.readOutput({ jobId: 'job', maxBytes: 64 * 1024 });
    const gap = await restarted.readOutput({ jobId: 'job', after: first.end, maxBytes: 64 * 1024 });
    expect(first.chunks[0]!.text).toBe(head.toString());
    expect(gap).toMatchObject({ truncated: true });
    expect(gap.chunks[0]!.text).toBe(Buffer.alloc(64 * 1024, 'T').toString());
    expect(offset(end) - offset(gap.end)).toBe(1024 * 1024 - 64 * 1024);
  }, 30_000);

  it('ends a bounded read with hasMore false even when later output exists', async () => {
    const { value } = await store();
    const end = await value.append('job', 'stdout', Buffer.from('abcdef'));
    const start = (await value.readOutput({ jobId: 'job' })).start;
    const result = await value.readOutput({ jobId: 'job', after: start, before: cursorAt(end, 3) });
    expect(result).toMatchObject({ hasMore: false, end: cursorAt(end, 3) });
    expect(result.chunks[0]!.text).toBe('abc');
  });

  it('expires all terminal output and advances a read from zero to the logical end', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z');
    const { value } = await store({ now: () => now });
    const end = await value.append('job', 'stdout', Buffer.from('finished'));
    await value.setTerminal('job');
    now = new Date('2026-01-09T00:00:00.000Z');
    await value.maintain(now);
    const result = await value.readOutput({ jobId: 'job' });
    expect(result).toMatchObject({ truncated: true, end, hasMore: false, chunks: [] });
  });

  it('splits an input above a tiny global ceiling and completes without stalling', async () => {
    const { value } = await store({ maxJobBytes: 4, maxGlobalBytes: 4 });
    await expect(value.append('job', 'stdout', Buffer.from('abcdefghij'))).resolves.toMatch(/^joc1\./);
    expect(await value.readOutput({ jobId: 'job' })).toMatchObject({ truncated: true, chunks: [expect.objectContaining({ text: 'ij' })] });
  });
});
