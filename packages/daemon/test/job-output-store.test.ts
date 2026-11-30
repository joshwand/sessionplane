import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cursorDistance, JobOutputStore, JobOutputStoreError } from '../src/job-output-store.js';
async function store(options: ConstructorParameters<typeof JobOutputStore>[1] = {}) {
  const home = await mkdtemp(join(tmpdir(), 'sessionplane-output-store-'));
  const value = new JobOutputStore(home, options);
  await value.load();
  return { home, value };
}
describe('JobOutputStore', () => {
  it('persists isolated per-job owner caps without changing other jobs', async () => {
    const { home, value } = await store();
    await value.append('a', 'stdout', Buffer.from('abcd')); await value.append('a', 'stdout', Buffer.from('efgh'));
    await value.append('b', 'stdout', Buffer.from('abcdefgh'));
    await expect(value.maintainOwner('a', 4)).resolves.toMatchObject({ capBytes: 4, retainedBytes: 4, generation: 1 });
    await value.append('b', 'stdout', Buffer.from('ijklmnop'));
    expect((await value.projection('a')).retainedBytes).toBe(4);
    expect((await value.projection('b')).retainedBytes).toBe(16);
    const restarted = new JobOutputStore(home); await restarted.load();
    await restarted.append('a', 'stdout', Buffer.from('zzzz'));
    expect((await restarted.projection('a')).retainedBytes).toBe(4);
    expect((await restarted.projection('b')).retainedBytes).toBe(16);
  });

  it('cap zero advances logical cursors while retaining no bytes', async () => {
    const { value } = await store();
    await value.maintainOwner('job', 0);
    const before = (await value.projection('job')).endCursor; const end = await value.append('job', 'stdout', Buffer.from('still-running'));
    expect(cursorDistance('job', before, end)).toBeGreaterThan(0);
    expect((await value.projection('job')).retainedBytes).toBe(0);
  });

  it('forgets retired output accounting without reopening its removed directory', async () => {
    const { home, value } = await store();
    await value.append('retired', 'stdout', Buffer.from('gone'));
    await value.setTerminal('retired');
    await value.forget('retired');
    await rm(join(home, 'jobs', 'retired'), { recursive: true, force: true });
    await expect(value.maintain()).resolves.toBeUndefined();
  });

  it('rejects foreign scoped maintenance and does not claim a lower cap when state persistence fails', async () => {
    const { home, value } = await store(); await value.append('job', 'stdout', Buffer.from('abcdefgh'));
    let fail = true;
    const failing = new JobOutputStore(home, { jobId: 'job', faults: { beforeStateWrite: () => { if (fail) throw new Error('disk'); } } }); await failing.load();
    await expect(failing.maintainOwner('job', 4)).rejects.toThrow('disk');
    const restarted = new JobOutputStore(home, { jobId: 'job' }); await restarted.load();
    await expect(restarted.maintainOwner('job')).resolves.toMatchObject({ capBytes: 8 * 1024 * 1024 });
    fail = false;
    await expect(new JobOutputStore(home, { jobId: 'other' }).load()).resolves.toBeDefined();
    await expect(new JobOutputStore(home, { jobId: 'other' }).maintainOwner('job', 4)).rejects.toMatchObject({ code: 'Invalid' });
  });
  it('reads bounded escaped output without acknowledging a reader', async () => {
    const { value } = await store();
    await value.append('job', 'stdout', Buffer.from('<one>\nsecond'));
    const before = await value.projection('job', 'session-a');
    const output = await value.readOutput({ jobId: 'job', maxBytes: 12, maxLines: 1 });
    expect(output.chunks[0]).toMatchObject({ text: '&lt;one&gt;\n' });
    expect(output.hasMore).toBe(true);
    expect(await value.projection('job', 'session-a')).toMatchObject({
      unreadBytes: before.unreadBytes,
    });
  });
  it('reads a bounded tail from genuine UTF-8-safe cursors', async () => {
    const { value } = await store();
    await value.append('job', 'stdout', Buffer.from(`first\n${'middle\n'.repeat(2000)}last 😀\n`));
    const tail = await value.readOutputTail({ jobId: 'job', maxBytes: 4096, maxLines: 8 });
    expect(tail.chunks.map((chunk) => chunk.text).join('')).toContain('last 😀');
    expect(tail.chunks.map((chunk) => chunk.text).join('')).not.toContain('first');
    await expect(value.readOutput({ jobId: 'job', after: tail.start, before: tail.end })).resolves.toMatchObject({ end: tail.end });
  });
  it('includes the final escaped binary byte and honors a custom before cursor', async () => {
    const { value } = await store();
    const before = await value.append('job', 'stdout', Buffer.concat([Buffer.alloc(8_000, 0x22), Buffer.from('END')]));
    await value.append('job', 'stdout', Buffer.from(' later'));
    const tail = await value.readOutputTail({ jobId: 'job', before, maxBytes: 64, maxLines: 10 });
    const text = tail.chunks.map((chunk) => chunk.text).join('');
    expect(text).toContain('END'); expect(text).not.toContain('later');
    expect(cursorDistance('job', tail.start, tail.end)).toBeLessThanOrEqual(10);
  });
  it('validates original tail bounds before replacing them with a suffix cursor', async () => {
    const { value } = await store(); const end = await value.append('job', 'stdout', Buffer.from('é tail'));
    await expect(value.readOutputTail({ jobId: 'job', after: 'nope' })).rejects.toMatchObject({ code: 'CursorInvalid' });
    const body = JSON.parse(Buffer.from(end.slice(5), 'base64url').toString()); body.o = 1;
    const middle = `joc1.${Buffer.from(JSON.stringify(body)).toString('base64url')}`;
    await expect(value.readOutputTail({ jobId: 'job', before: middle })).rejects.toMatchObject({ code: 'CursorInvalid' });
  });
  // Retention writes the oversized frame and then persists the trimmed output state.
  it('marks a retained gap while returning the final retained tail', async () => {
    const { value } = await store({ maxJobBytes: 64 });
    await value.append('job', 'stdout', Buffer.alloc(1024, 0x61)); await value.append('job', 'stdout', Buffer.from('final-tail'));
    const tail = await value.readOutputTail({ jobId: 'job', maxBytes: 64, maxLines: 10 });
    expect(tail.chunks.map((chunk) => chunk.text).join('')).toContain('final-tail');
    expect(tail.truncated).toBe(true);
  }, 30_000);
  it('counts a final unterminated line and rejects unsafe tiny tail limits', async () => {
    const { value } = await store();
    await value.append('job', 'stdout', Buffer.from('one\ntwo\nlast-without-newline'));
    await expect(value.readOutputTail({ jobId: 'job', maxBytes: 64, maxLines: 1 })).resolves.toMatchObject({ chunks: [expect.objectContaining({ text: 'ut-newline' })] });
    await expect(value.readOutputTail({ jobId: 'job', maxBytes: 5, maxLines: 1 })).rejects.toMatchObject({ code: 'LimitExceeded' });
  });
  it('keeps agent watermarks separate, CAS-protected, and durable', async () => {
    const { home, value } = await store();
    const end = await value.append('job', 'stdout', Buffer.from('hello'));
    const initial = (await value.readOutput({ jobId: 'job' })).start;
    await value.ackAgent({ jobId: 'job', sessionId: 'a', through: end, expectedPrevious: initial });
    await expect(
      value.ackAgent({ jobId: 'job', sessionId: 'a', through: end, expectedPrevious: initial }),
    ).rejects.toMatchObject({ code: 'CursorConflict' });
    expect((await value.projection('job', 'a')).unreadBytes).toBe(0);
    expect((await value.projection('job', 'b')).unreadBytes).toBe(5);
    const restarted = new JobOutputStore(home);
    await restarted.load();
    expect((await restarted.projection('job', 'a')).unreadBytes).toBe(0);
  });
  it('rejects malformed, foreign, noncanonical and out-of-range cursors', async () => {
    const { value } = await store();
    const end = await value.append('job', 'stdout', Buffer.from('x'));
    await expect(value.readOutput({ jobId: 'job', after: 'nope' })).rejects.toMatchObject({
      code: 'CursorInvalid',
    });
    await expect(value.readOutput({ jobId: 'other', after: end })).rejects.toMatchObject({
      code: 'CursorInvalid',
    });
    const body = JSON.parse(Buffer.from(end.slice(5), 'base64url').toString());
    body.o = 9;
    await expect(
      value.readOutput({
        jobId: 'job',
        after: `joc1.${Buffer.from(JSON.stringify(body)).toString('base64url')}`,
      }),
    ).rejects.toMatchObject({ code: 'CursorInvalid' });
  });
  it('rejects cursors inside a complete UTF-8 code point for reads and acknowledgements', async () => {
    const { value } = await store();
    const end = await value.append('job', 'stdout', Buffer.from('é'));
    const body = JSON.parse(Buffer.from(end.slice(5), 'base64url').toString());
    body.o = 1;
    const middle = `joc1.${Buffer.from(JSON.stringify(body)).toString('base64url')}`;
    await expect(value.readOutput({ jobId: 'job', after: middle })).rejects.toMatchObject({
      code: 'CursorInvalid',
    });
    await expect(value.readOutput({ jobId: 'job', before: middle })).rejects.toMatchObject({
      code: 'CursorInvalid',
    });
    await expect(
      value.ackAgent({ jobId: 'job', sessionId: 'a', through: middle }),
    ).rejects.toMatchObject({ code: 'CursorInvalid' });
  });
  it('pages invalid UTF-8 bytes without rejecting its own escaped cursor', async () => {
    const { value } = await store();
    await value.append('job', 'stdout', Buffer.from([0xe0, 0x80, 0x80]));
    const first = await value.readOutput({ jobId: 'job', maxBytes: 4 });
    expect(first.chunks[0]!.text).toBe('\\xE0');
    expect((await value.readOutput({ jobId: 'job', after: first.end })).chunks[0]!.text).toBe(
      '\\x80\\x80',
    );
  });

  it('rejects a watermark inside a valid incomplete UTF-8 prefix', async () => {
    const { value } = await store();
    const end = await value.append('job', 'stdout', Buffer.from([0xf0, 0x9f]));
    const body = JSON.parse(Buffer.from(end.slice(5), 'base64url').toString());
    body.o = 1;
    const middle = `joc1.${Buffer.from(JSON.stringify(body)).toString('base64url')}`;
    await expect(
      value.ackAgent({ jobId: 'job', sessionId: 'a', through: middle }),
    ).rejects.toMatchObject({ code: 'CursorInvalid' });
  });
  it('does not replace a unicode sequence split between appends, then renders it', async () => {
    const { value } = await store();
    const smile = Buffer.from('😀');
    await value.append('job', 'stdout', smile.subarray(0, 2));
    const waiting = await value.readOutput({ jobId: 'job' });
    expect(waiting.chunks).toEqual([]);
    expect(waiting.end).toBe(waiting.start);
    await value.append('job', 'stdout', smile.subarray(2));
    expect((await value.readOutput({ jobId: 'job', after: waiting.end })).chunks[0]!.text).toBe(
      '😀',
    );
  });
  it('rolls retained frames and reports unread loss', async () => {
    const { value } = await store({ maxJobBytes: 6, maxGlobalBytes: 12 });
    await value.append('job', 'stdout', Buffer.from('abcd'));
    await value.append('job', 'stdout', Buffer.from('efgh'));
    const p = await value.projection('job', 'reader');
    expect(p.unreadBytes).toBe(4);
    expect(p.removedUnreadBytes).toBe(4);
    const output = await value.readOutput({ jobId: 'job' });
    expect(output.truncated).toBe(true);
    expect(output.chunks[0]!.text).toBe('efgh');
  });
  it('leaves old reader state intact if its atomic write fails', async () => {
    const { home, value } = await store();
    const end = await value.append('job', 'stdout', Buffer.from('x'));
    const start = (await value.readOutput({ jobId: 'job' })).start;
    (value as any).options.faults = {
      beforeReadersRename: () => {
        throw new Error('disk full');
      },
    };
    await expect(
      value.ackAgent({ jobId: 'job', sessionId: 'a', through: end, expectedPrevious: start }),
    ).rejects.toThrow('disk full');
    const restarted = new JobOutputStore(home);
    await restarted.load();
    expect((await restarted.projection('job', 'a')).unreadBytes).toBe(1);
  });
  it('expires terminal output without deleting its logical cursor state', async () => {
    let now = new Date('2026-01-01T00:00:00.000Z');
    const { home, value } = await store({ now: () => now });
    const end = await value.append('job', 'stdout', Buffer.from('finished'));
    await value.setTerminal('job');
    now = new Date('2026-01-09T00:00:00.000Z');
    await value.maintain(now);
    expect(await value.readOutput({ jobId: 'job', after: end })).toMatchObject({ end, chunks: [] });
    expect((await value.projection('job', 'reader')).removedUnreadBytes).toBe(8);
    const restarted = new JobOutputStore(home);
    await restarted.load();
    expect((await restarted.projection('job', 'reader')).removedUnreadBytes).toBe(8);
  });
  it('evicts the oldest job when the global budget fills', async () => {
    const { value } = await store({ maxJobBytes: 6, maxGlobalBytes: 6 });
    await value.append('old', 'stdout', Buffer.from('1234'), '2026-01-01T00:00:00.000Z');
    await value.append('new', 'stdout', Buffer.from('5678'), '2026-01-02T00:00:00.000Z');
    expect((await value.projection('old', 'reader')).removedUnreadBytes).toBe(4);
    expect((await value.projection('new', 'reader')).unreadBytes).toBe(4);
  });
});
