// The listing search enumerates over.
//
// SearchService no longer rescans the whole store per search; it takes
// SessionService's TTL-cached listing. That is only safe because
// listSessionsForSearch sweeps the projects tree first, so the cache can never
// hide a session, misdate one, or offer one that is gone. These tests pin that
// — a cached listing that quietly drops a new session turns search into a
// thing that silently loses hits, which is worse than no search.
//
// Every test builds its own temp claudeDir. Nothing here reads the real
// ~/.claude.

import { mkdirSync, mkdtempSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { SearchService } from '../src/search.js';
import { SessionService } from '../src/sessions.js';
import type { DaemonEnv } from '../src/env.js';

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const ALPHA = '/Users/test/alpha';

interface Fixture {
  sessions: SessionService;
  search: SearchService;
  claudeDir: string;
}

/** A fresh claudeDir plus the SessionService/SearchService pair server.ts wires. */
function newFixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'sessionplane-search-listing-'));
  roots.push(root);
  const claudeDir = join(root, '.claude');
  mkdirSync(join(claudeDir, 'projects'), { recursive: true });
  const env: DaemonEnv = {
    claudeDir,
    claudeStateFile: join(root, '.claude.json'),
    stateDir: join(root, '.sessionplane'),
  };
  const sessions = new SessionService(env, { codexCatalog: null });
  const search = new SearchService(sessions.store, {
    listSessions: () => sessions.listSessionsForSearch(),
  });
  return { sessions, search, claudeDir };
}

function mangle(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-');
}

function sessionId(n: number): string {
  return `00000000-0000-4000-9000-${n.toString(16).padStart(12, '0')}`;
}

let uuidCounter = 0;
function nextUuid(): string {
  uuidCounter += 1;
  return `00000000-0000-4000-8000-${uuidCounter.toString(16).padStart(12, '0')}`;
}

function prompt(cwd: string, text: string, timestamp = '2026-08-01T00:00:00.000Z'): string {
  return JSON.stringify({
    cwd,
    type: 'user',
    uuid: nextUuid(),
    parentUuid: null,
    timestamp,
    message: { role: 'user', content: text },
  });
}

function transcriptPath(claudeDir: string, cwd: string, id: string): string {
  const dir = join(claudeDir, 'projects', mangle(cwd));
  mkdirSync(dir, { recursive: true });
  return join(dir, `${id}.jsonl`);
}

function writeSession(
  claudeDir: string,
  cwd: string,
  id: string,
  lines: string[],
  mtimeSeconds?: number,
): string {
  const path = transcriptPath(claudeDir, cwd, id);
  writeFileSync(path, lines.join('\n') + '\n');
  if (mtimeSeconds !== undefined) utimesSync(path, mtimeSeconds, mtimeSeconds);
  return path;
}

describe('search enumeration over the cached session listing', () => {
  it('finds a session created after the previous search, with no cache invalidation', async () => {
    const { search, claudeDir } = newFixture();
    writeSession(claudeDir, ALPHA, sessionId(1), [prompt(ALPHA, 'the first prompt about zorblat')]);

    const before = await search.search({ query: 'zorblat' });
    expect(before.hits).toHaveLength(1);
    expect(before.stats.filesTotal).toBe(1);

    // A second Claude Code process starts a session. Nothing tells the daemon,
    // and the listing cache's TTL has not run out — this is exactly the window
    // a naive cached listing would lose.
    writeSession(claudeDir, ALPHA, sessionId(2), [prompt(ALPHA, 'a later prompt about zorblat')]);

    const after = await search.search({ query: 'zorblat' });
    expect(after.stats.filesTotal).toBe(2);
    expect(after.hits.map((h) => h.sessionId).sort()).toEqual([sessionId(1), sessionId(2)]);
  });

  it('finds text appended to a session the cached listing already knew', async () => {
    const { search, claudeDir } = newFixture();
    const path = writeSession(claudeDir, ALPHA, sessionId(3), [prompt(ALPHA, 'opening remarks')]);

    const before = await search.search({ query: 'zorblat' });
    expect(before.hits).toHaveLength(0);

    writeFileSync(path, prompt(ALPHA, 'now we mention zorblat') + '\n', { flag: 'a' });

    const after = await search.search({ query: 'zorblat' });
    expect(after.hits).toHaveLength(1);
    expect(after.hits[0]!.sessionId).toBe(sessionId(3));
  });

  it('reports the mtime the filesystem has now, so scope.since cannot exclude a fresh write', async () => {
    const { sessions, search, claudeDir } = newFixture();
    // The transcript starts out looking a year old.
    const stale = Date.UTC(2025, 0, 1) / 1000;
    const path = writeSession(
      claudeDir,
      ALPHA,
      sessionId(4),
      [prompt(ALPHA, 'ancient history', '2025-01-01T00:00:00.000Z')],
      stale,
    );

    const listedStale = await sessions.listSessionsForSearch();
    expect(listedStale[0]!.mtimeMs).toBeCloseTo(stale * 1000, -1);

    // It is then written to, inside the listing cache's TTL.
    const fresh = Date.UTC(2026, 7, 1) / 1000;
    writeFileSync(path, prompt(ALPHA, 'today we mention zorblat', '2026-08-01T12:00:00.000Z') + '\n', {
      flag: 'a',
    });
    utimesSync(path, fresh, fresh);

    const listed = await sessions.listSessionsForSearch();
    expect(listed).toHaveLength(1);
    expect(listed[0]!.mtimeMs).toBeCloseTo(fresh * 1000, -1);

    // A stale mtime here would have filtered the session out before it was
    // ever opened.
    const result = await search.search({
      query: 'zorblat',
      scope: { since: '2026-07-01T00:00:00.000Z' },
    });
    expect(result.stats.filesTotal).toBe(1);
    expect(result.hits.map((h) => h.sessionId)).toEqual([sessionId(4)]);
  });

  it('drops a transcript deleted since the cached listing, rather than counting it', async () => {
    const { sessions, search, claudeDir } = newFixture();
    writeSession(claudeDir, ALPHA, sessionId(5), [prompt(ALPHA, 'keeper mentions zorblat')]);
    const doomed = writeSession(claudeDir, ALPHA, sessionId(6), [
      prompt(ALPHA, 'doomed mentions zorblat'),
    ]);

    const before = await search.search({ query: 'zorblat' });
    expect(before.stats.filesTotal).toBe(2);

    unlinkSync(doomed);

    const listed = await sessions.listSessionsForSearch();
    expect(listed.map((s) => s.sessionId)).toEqual([sessionId(5)]);

    const after = await search.search({ query: 'zorblat' });
    expect(after.stats.filesTotal).toBe(1);
    expect(after.hits.map((h) => h.sessionId)).toEqual([sessionId(5)]);
  });

  it('lists newest first, so the scan order and hit caps still favour recent work', async () => {
    const { sessions, claudeDir } = newFixture();
    const base = Date.UTC(2026, 0, 1) / 1000;
    writeSession(claudeDir, ALPHA, sessionId(7), [prompt(ALPHA, 'oldest')], base);
    writeSession(claudeDir, ALPHA, sessionId(8), [prompt(ALPHA, 'newest')], base + 7200);
    writeSession(claudeDir, ALPHA, sessionId(9), [prompt(ALPHA, 'middle')], base + 3600);

    const listed = await sessions.listSessionsForSearch();

    expect(listed.map((s) => s.sessionId)).toEqual([sessionId(8), sessionId(9), sessionId(7)]);
  });

  it('reads head and tail only for transcripts that are new or have changed', async () => {
    // This is the whole point of the change: an unchanged transcript must cost
    // a stat, not the up-to-512 KB head+tail read a full rescan pays.
    const { sessions, claudeDir } = newFixture();
    writeSession(claudeDir, ALPHA, sessionId(10), [prompt(ALPHA, 'settled work')]);
    const growing = writeSession(claudeDir, ALPHA, sessionId(11), [prompt(ALPHA, 'live work')]);

    await sessions.listSessionsForSearch();

    const store = sessions.store;
    const original = store.sessionMeta.bind(store);
    const reread: string[] = [];
    store.sessionMeta = async (path: string) => {
      reread.push(path);
      return original(path);
    };

    // Nothing changed: no transcript is re-read.
    await sessions.listSessionsForSearch();
    expect(reread).toEqual([]);

    // One session grows and one appears. Only the new one needs a head+tail
    // read; the grown one keeps its cached metadata with the fresh mtime and
    // size stamped on, since its record text is the extract cache's job.
    writeFileSync(growing, prompt(ALPHA, 'more live work') + '\n', { flag: 'a' });
    const created = writeSession(claudeDir, ALPHA, sessionId(12), [prompt(ALPHA, 'brand new')]);

    const listed = await sessions.listSessionsForSearch();

    expect(reread).toEqual([created]);
    expect(listed.map((s) => s.sessionId).sort()).toEqual([
      sessionId(10),
      sessionId(11),
      sessionId(12),
    ]);
  });
});
