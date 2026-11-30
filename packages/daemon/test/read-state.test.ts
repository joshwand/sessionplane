import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ReadStateStore } from '../src/read-state.js';

const SEED = '2026-08-01T00:00:00.000Z';
const BEFORE_SEED = '2026-07-31T00:00:00.000Z';
const AFTER_SEED = '2026-08-02T00:00:00.000Z';
const LATER = '2026-08-03T00:00:00.000Z';
const NOW = '2026-08-05T00:00:00.000Z';

let dir: string;
let path: string;
let clock: string;

const now = () => new Date(clock);
const open = () => ReadStateStore.open(path, now);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sessionplane-read-state-'));
  path = join(dir, 'read-state.json');
  clock = SEED;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('ReadStateStore', () => {
  it('seeds on first creation so existing history starts read', async () => {
    const store = await open();
    expect(store.seededAt).toBe(SEED);
    expect(JSON.parse(readFileSync(path, 'utf8')).seededAt).toBe(SEED);
    expect(store.isUnread({ sessionId: 'a', status: 'done', lastActivityAt: BEFORE_SEED })).toBe(false);
  });

  it('marks a session unread when a turn ends after the watermark', async () => {
    const store = await open();
    expect(store.isUnread({ sessionId: 'a', status: 'done', lastActivityAt: AFTER_SEED })).toBe(true);
  });

  it('does not flag a running session', async () => {
    const store = await open();
    expect(store.isUnread({ sessionId: 'a', status: 'running', lastActivityAt: AFTER_SEED })).toBe(false);
  });

  it('flags needs-input observed after the watermark, even with old activity', async () => {
    const store = await open();
    const input = { sessionId: 'a', status: 'needs-input' as const, lastActivityAt: BEFORE_SEED };
    expect(store.isUnread(input)).toBe(false);
    expect(store.isUnread({ ...input, needsInputSince: AFTER_SEED })).toBe(true);
  });

  it('mark read moves the watermark to at least lastActivityAt and clears markedUnread', async () => {
    const store = await open();
    store.mark([{ sessionId: 'a', lastActivityAt: AFTER_SEED }], false);
    expect(store.isUnread({ sessionId: 'a', status: 'done', lastActivityAt: BEFORE_SEED })).toBe(true);
    clock = NOW;
    expect(store.mark([{ sessionId: 'a', lastActivityAt: AFTER_SEED }], true)).toEqual(['a']);
    expect(store.isUnread({ sessionId: 'a', status: 'done', lastActivityAt: AFTER_SEED })).toBe(false);

    // Activity timestamped later than the clock still counts as read.
    const future = '2026-09-01T00:00:00.000Z';
    store.mark([{ sessionId: 'b', lastActivityAt: future }], true);
    expect(store.isUnread({ sessionId: 'b', status: 'done', lastActivityAt: future })).toBe(false);
  });

  it('mark unread survives old activity until the next read', async () => {
    const store = await open();
    const input = { sessionId: 'a', status: 'done' as const, lastActivityAt: BEFORE_SEED };
    store.mark([{ sessionId: 'a', lastActivityAt: BEFORE_SEED }], false);
    expect(store.isUnread(input)).toBe(true);
    store.mark([{ sessionId: 'a', lastActivityAt: BEFORE_SEED }], true);
    expect(store.isUnread(input)).toBe(false);
  });

  it('reports only records that changed', async () => {
    const store = await open();
    expect(store.mark([{ sessionId: 'a', lastActivityAt: BEFORE_SEED }], false)).toEqual(['a']);
    expect(store.mark([{ sessionId: 'a', lastActivityAt: BEFORE_SEED }], false)).toEqual([]);
  });

  it('prunes records for sessions absent from the listing', async () => {
    const store = await open();
    store.mark(
      [
        { sessionId: 'keep', lastActivityAt: LATER },
        { sessionId: 'gone', lastActivityAt: LATER },
      ],
      false,
    );
    expect(store.prune(new Set(['keep']))).toEqual(['gone']);
    expect(store.prune(new Set(['keep']))).toEqual([]);
  });

  it('round-trips through the file', async () => {
    const store = await open();
    store.mark([{ sessionId: 'a', lastActivityAt: LATER }], false);
    store.mark([{ sessionId: 'b', lastActivityAt: LATER }], true);
    await store.flush();
    clock = NOW;
    const reopened = await open();
    expect(reopened.seededAt).toBe(SEED);
    expect(reopened.isUnread({ sessionId: 'a', status: 'done', lastActivityAt: BEFORE_SEED })).toBe(true);
    expect(reopened.isUnread({ sessionId: 'b', status: 'done', lastActivityAt: LATER })).toBe(false);
    expect(reopened.isUnread({ sessionId: 'b', status: 'done', lastActivityAt: NOW })).toBe(true);
  });

  it('tolerates a corrupt file by reseeding', async () => {
    writeFileSync(path, '{not json');
    clock = NOW;
    const store = await open();
    expect(store.seededAt).toBe(NOW);
    expect(JSON.parse(readFileSync(path, 'utf8')).version).toBe(1);
  });

  it('tolerates a wrong version or malformed records', async () => {
    writeFileSync(path, JSON.stringify({ version: 99, seededAt: SEED, sessions: {} }));
    clock = NOW;
    expect((await open()).seededAt).toBe(NOW);
    writeFileSync(path, JSON.stringify({ version: 1, seededAt: SEED, sessions: { a: 5, b: { readAt: 'x' } } }));
    const store = await open();
    expect(store.seededAt).toBe(SEED);
    expect(store.isUnread({ sessionId: 'b', status: 'done', lastActivityAt: BEFORE_SEED })).toBe(false);
  });
});
