// SearchService against a fixture store: what the pre-filter must never drop,
// what the stat validation guarantees about freshness, and what the caps are
// allowed to say about their own truncation.
//
// Every test builds its own temp claudeDir. Nothing here reads the real
// ~/.claude — a test whose result depends on what the user worked on last week is
// not a test.

import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { ClaudeStore } from '@sessionplane/transcript';

import {
  SearchAbortedError,
  SearchParamsError,
  SearchService,
  SEARCH_MAX_HITS,
  SEARCH_MAX_HITS_LIMIT,
  SEARCH_MAX_HITS_PER_SESSION,
} from '../src/search.js';

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/** A fresh, empty claudeDir nobody else writes to. */
function newStoreRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'sessionplane-search-'));
  roots.push(root);
  mkdirSync(join(root, '.claude', 'projects'), { recursive: true });
  return join(root, '.claude');
}

function mangle(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-');
}

let uuidCounter = 0;
function nextUuid(): string {
  uuidCounter += 1;
  const hex = uuidCounter.toString(16).padStart(12, '0');
  return `00000000-0000-4000-8000-${hex}`;
}

function sessionId(n: number): string {
  return `00000000-0000-4000-9000-${n.toString(16).padStart(12, '0')}`;
}

function prompt(text: string, timestamp = '2026-08-01T00:00:00.000Z'): object {
  return {
    type: 'user',
    uuid: nextUuid(),
    parentUuid: null,
    timestamp,
    message: { role: 'user', content: text },
  };
}

function reply(text: string, timestamp = '2026-08-01T00:00:01.000Z'): object {
  return {
    type: 'assistant',
    uuid: nextUuid(),
    parentUuid: null,
    timestamp,
    message: { role: 'assistant', model: 'claude-x', content: [{ type: 'text', text }] },
  };
}

function envelope(cwd: string, record: object): object {
  return { cwd, ...record };
}

/** Write one transcript into `claudeDir` under the project dir for `cwd`. */
function writeSession(
  claudeDir: string,
  cwd: string,
  id: string,
  records: object[],
  mtimeSeconds?: number,
): string {
  const dir = join(claudeDir, 'projects', mangle(cwd));
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${id}.jsonl`);
  writeFileSync(path, records.map((r) => JSON.stringify(envelope(cwd, r))).join('\n') + '\n');
  if (mtimeSeconds !== undefined) utimesSync(path, mtimeSeconds, mtimeSeconds);
  return path;
}

function serviceFor(claudeDir: string, options = {}): SearchService {
  return new SearchService(new ClaudeStore({ claudeDir }), options);
}

const ALPHA = '/Users/test/alpha';
const BETA = '/Users/test/beta';

describe('SearchService finds what is there', () => {
  it('returns the matching record from the project the query names', async () => {
    const claudeDir = newStoreRoot();
    writeSession(claudeDir, ALPHA, sessionId(1), [
      prompt('please wire up the pagination cursor'),
      reply('done, the cursor is a byte offset'),
    ]);
    writeSession(claudeDir, BETA, sessionId(2), [prompt('something else entirely')]);

    const result = await serviceFor(claudeDir).search({ query: 'pagination' });

    expect(result.hits).toHaveLength(1);
    const hit = result.hits[0]!;
    expect(hit.sessionId).toBe(sessionId(1));
    expect(hit.projectPath).toBe(ALPHA);
    expect(hit.field).toBe('user');
    expect(hit.snippet).toContain('pagination');
    // The reported range must index the verbatim snippet, not a folded copy.
    const [start, length] = hit.ranges[0]!;
    expect(hit.snippet.slice(start, start + length).toLowerCase()).toBe('pagination');
    expect(Number(hit.cursor)).toBeGreaterThan(0);
    expect(result.stats.filesTotal).toBe(2);
    expect(result.stats.truncated).toBe(false);
  });

  it('matches case-insensitively, so the pre-filter cannot drop a differently-cased hit', async () => {
    const claudeDir = newStoreRoot();
    writeSession(claudeDir, ALPHA, sessionId(3), [prompt('The Pagination Cursor Story')]);

    const lower = await serviceFor(claudeDir).search({ query: 'pagination' });
    const upper = await serviceFor(claudeDir).search({ query: 'PAGINATION' });
    const mixed = await serviceFor(claudeDir).search({ query: 'PaGiNaTiOn' });

    expect(lower.hits).toHaveLength(1);
    expect(upper.hits).toHaveLength(1);
    expect(mixed.hits).toHaveLength(1);
    expect(lower.stats.filesScanned).toBe(1);
  });

  it('AND-s terms across a record and skips files missing any one of them', async () => {
    const claudeDir = newStoreRoot();
    writeSession(claudeDir, ALPHA, sessionId(4), [prompt('cursor and snippet in one prompt')]);
    writeSession(claudeDir, BETA, sessionId(5), [prompt('cursor only, no other term here')]);

    const result = await serviceFor(claudeDir).search({ query: 'cursor snippet' });

    expect(result.hits.map((h) => h.sessionId)).toEqual([sessionId(4)]);
  });

  it('finds a non-ASCII term the byte pre-filter cannot fold', async () => {
    const claudeDir = newStoreRoot();
    writeSession(claudeDir, ALPHA, sessionId(6), [prompt('the café migration notes')]);

    const result = await serviceFor(claudeDir).search({ query: 'café' });

    expect(result.hits).toHaveLength(1);
    expect(result.hits[0]!.snippet).toContain('café');
  });

  it('never returns a hit from an attachment record, which echoes the tool roster', async () => {
    const claudeDir = newStoreRoot();
    writeSession(claudeDir, ALPHA, sessionId(7), [
      {
        type: 'attachment',
        uuid: nextUuid(),
        timestamp: '2026-08-01T00:00:00.000Z',
        attachment: { type: 'tool-roster', tools: ['pagination'] },
      },
    ]);

    const result = await serviceFor(claudeDir).search({ query: 'pagination' });

    expect(result.hits).toHaveLength(0);
    // The pre-filter passed the file — the bytes are in it — so this is the
    // record classifier doing the rejecting, which is the point.
    expect(result.stats.filesScanned).toBe(1);
  });
});

/** Write a transcript verbatim, for fixtures whose exact bytes are the point. */
function writeRawSession(claudeDir: string, cwd: string, id: string, lines: string[]): string {
  const dir = join(claudeDir, 'projects', mangle(cwd));
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${id}.jsonl`);
  writeFileSync(path, lines.join('\n') + '\n');
  return path;
}

// The pre-filter reads raw bytes; the search answers about decoded text. Every
// test here is a case where those two disagree, and the only acceptable
// resolution is that the file gets parsed. A pre-filter that guesses wrong in
// this direction loses a real hit and says nothing about having lost it.
describe('SearchService pre-filter never drops a real hit', () => {
  it('finds a term whose stored form escapes an interior quote', async () => {
    const claudeDir = newStoreRoot();
    // On disk this record's text reads say "hello" — the quotes are \" there,
    // so the raw bytes hold no run matching the term.
    writeSession(claudeDir, ALPHA, sessionId(40), [prompt('he typed say "hello" and left')]);

    const result = await serviceFor(claudeDir).search({ query: '"hello"' });

    expect(result.hits).toHaveLength(1);
    expect(result.hits[0]!.snippet).toContain('"hello"');
  });

  it('finds a term containing a backslash, which the file doubles', async () => {
    const claudeDir = newStoreRoot();
    writeSession(claudeDir, ALPHA, sessionId(41), [prompt('open C:\\Users\\dev now')]);

    const result = await serviceFor(claudeDir).search({ query: 'c:\\users\\dev' });

    expect(result.hits).toHaveLength(1);
    expect(result.hits[0]!.snippet).toContain('C:\\Users\\dev');
  });

  it('finds a term a \\u escape wrote out of the raw bytes', async () => {
    const claudeDir = newStoreRoot();
    const line = JSON.stringify(envelope(ALPHA, prompt('the zorblat protocol')));
    // Legal JSON for the same text, and a form a byte search for the term
    // cannot see: z\u006frblat decodes to zorblat.
    const escaped = line.replace('zorblat', 'z\\u006frblat');
    expect(escaped).not.toContain('zorblat');
    writeRawSession(claudeDir, ALPHA, sessionId(42), [escaped]);

    const result = await serviceFor(claudeDir).search({ query: 'zorblat' });

    expect(result.hits).toHaveLength(1);
    expect(result.hits[0]!.snippet).toContain('zorblat');
  });

  it('finds a term a character that case-folds onto ASCII hid', async () => {
    const claudeDir = newStoreRoot();
    // U+212A KELVIN SIGN folds to ASCII k, so this text matches the term while
    // the file holds no ASCII k at all.
    writeSession(claudeDir, ALPHA, sessionId(43), [prompt('measured 300 \u212aelvin today')]);

    const result = await serviceFor(claudeDir).search({ query: 'kelvin' });

    expect(result.hits).toHaveLength(1);
  });

  it('finds a number the extractor re-rendered into different digits', async () => {
    const claudeDir = newStoreRoot();
    // A tool input holding 1e3. The extractor runs numbers through String, so
    // the searchable text says 1000 — digits the file does not contain.
    const record = {
      type: 'assistant',
      uuid: nextUuid(),
      parentUuid: null,
      timestamp: '2026-08-01T00:00:01.000Z',
      message: {
        role: 'assistant',
        model: 'claude-x',
        content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { count: 0 } }],
      },
    };
    // JSON.stringify canonicalises 1e3 to 1000, so the exponent form has to be
    // written into the bytes by hand — which is the case being tested.
    const line = JSON.stringify(envelope(ALPHA, record)).replace('"count":0', '"count":1e3');
    expect(line).toContain('1e3');
    expect(line).not.toContain('1000');
    writeRawSession(claudeDir, ALPHA, sessionId(47), [line]);

    const result = await serviceFor(claudeDir).search({ query: '1000' });

    expect(result.hits).toHaveLength(1);
    expect(result.hits[0]!.field).toBe('tool_input');
  });

  it('finds a path term in a file that escapes its slashes', async () => {
    const claudeDir = newStoreRoot();
    const line = JSON.stringify(envelope(ALPHA, prompt('edit src/app/main.ts please')));
    const escaped = line.replace(/src\/app\/main\.ts/, 'src\\/app\\/main.ts');
    expect(escaped).not.toContain('src/app/main.ts');
    writeRawSession(claudeDir, ALPHA, sessionId(48), [escaped]);

    const result = await serviceFor(claudeDir).search({ query: 'src/app/main.ts' });

    expect(result.hits).toHaveLength(1);
  });

  it('still rejects a file that genuinely cannot match', async () => {
    const claudeDir = newStoreRoot();
    writeSession(claudeDir, ALPHA, sessionId(44), [prompt('nothing relevant in here')]);
    writeSession(claudeDir, BETA, sessionId(45), [prompt('the zorblat protocol')]);

    const result = await serviceFor(claudeDir).search({ query: 'zorblat' });

    expect(result.hits).toHaveLength(1);
    expect(result.hits[0]!.sessionId).toBe(sessionId(45));
    // Both files were read and examined; only one was parsed.
    expect(result.stats.filesScanned).toBe(2);
  });
});

describe('SearchService cache budget', () => {
  it('answers from an uncached scan when the extract does not fit the budget', async () => {
    const claudeDir = newStoreRoot();
    writeSession(claudeDir, ALPHA, sessionId(46), [
      prompt('the zorblat protocol needs a cursor'),
      reply('zorblat again, for good measure'),
    ]);
    const service = serviceFor(claudeDir, { cacheBudgetBytes: 1 });

    const first = await service.search({ query: 'zorblat' });
    const second = await service.search({ query: 'zorblat' });

    expect(first.hits).toHaveLength(2);
    expect(second.hits.map((h) => h.uuid)).toEqual(first.hits.map((h) => h.uuid));
    // Nothing was retained, which is the point of the fallback.
    expect(service.cachedBytes).toBe(0);
  });

  it('evicts least recently used extracts rather than exceeding the budget', async () => {
    const claudeDir = newStoreRoot();
    for (let n = 0; n < 6; n++) {
      writeSession(claudeDir, ALPHA, sessionId(50 + n), [
        prompt(`session ${n} talks about zorblat and padding `.repeat(20)),
      ]);
    }
    const budget = 4000;
    const service = serviceFor(claudeDir, { cacheBudgetBytes: budget });

    const result = await service.search({ query: 'zorblat' });

    expect(result.hits).toHaveLength(6);
    expect(service.cachedBytes).toBeGreaterThan(0);
    expect(service.cachedBytes).toBeLessThanOrEqual(budget);
    // Every session is still found after eviction, from disk if not from cache.
    const again = await service.search({ query: 'zorblat' });
    expect(again.hits).toHaveLength(6);
  });
});

describe('SearchService freshness', () => {
  it('serves fresh results after a file changes between two searches', async () => {
    const claudeDir = newStoreRoot();
    const path = writeSession(claudeDir, ALPHA, sessionId(8), [prompt('first version of the text')]);
    const service = serviceFor(claudeDir);

    const before = await service.search({ query: 'refactor' });
    expect(before.hits).toHaveLength(0);
    expect(service.cachedBytes).toBe(0); // pre-filter rejected it; nothing cached

    const warm = await service.search({ query: 'first' });
    expect(warm.hits).toHaveLength(1);
    expect(service.cachedBytes).toBeGreaterThan(0);

    // Rewrite with different content. Same path, new size and mtime.
    writeFileSync(
      path,
      [prompt('first version of the text'), prompt('now mentioning refactor as well')]
        .map((r) => JSON.stringify(envelope(ALPHA, r)))
        .join('\n') + '\n',
    );

    const after = await service.search({ query: 'refactor' });
    expect(after.hits).toHaveLength(1);
    expect(after.hits[0]!.snippet).toContain('refactor');
  });

  it('reuses the cache when the file has not changed', async () => {
    const claudeDir = newStoreRoot();
    const path = writeSession(claudeDir, ALPHA, sessionId(9), [prompt('cached prompt about cursors')]);
    const service = serviceFor(claudeDir);

    await service.search({ query: 'cursors' });
    const bytes = service.cachedBytes;
    expect(bytes).toBeGreaterThan(0);

    const again = await service.search({ query: 'cached' });
    expect(again.hits).toHaveLength(1);
    // A second extract of the same file would have grown the cache.
    expect(service.cachedBytes).toBe(bytes);
    expect(path).toContain(sessionId(9));
  });
});

describe('SearchService scope', () => {
  it('narrows to one project by cwd', async () => {
    const claudeDir = newStoreRoot();
    writeSession(claudeDir, ALPHA, sessionId(10), [prompt('shared word here')]);
    writeSession(claudeDir, BETA, sessionId(11), [prompt('shared word there')]);

    const all = await serviceFor(claudeDir).search({ query: 'shared' });
    const narrowed = await serviceFor(claudeDir).search({
      query: 'shared',
      scope: { projectPath: BETA },
    });

    expect(all.hits).toHaveLength(2);
    expect(all.stats.filesTotal).toBe(2);
    expect(narrowed.hits.map((h) => h.sessionId)).toEqual([sessionId(11)]);
    expect(narrowed.stats.filesTotal).toBe(1);
  });

  it('narrows to named sessions', async () => {
    const claudeDir = newStoreRoot();
    writeSession(claudeDir, ALPHA, sessionId(12), [prompt('shared word here')]);
    writeSession(claudeDir, ALPHA, sessionId(13), [prompt('shared word there')]);

    const result = await serviceFor(claudeDir).search({
      query: 'shared',
      scope: { sessionIds: [sessionId(13)] },
    });

    expect(result.hits.map((h) => h.sessionId)).toEqual([sessionId(13)]);
    expect(result.stats.filesTotal).toBe(1);
  });

  it('narrows by since, on both the session mtime and the record timestamp', async () => {
    const claudeDir = newStoreRoot();
    const oldSeconds = Date.parse('2026-07-01T00:00:00.000Z') / 1000;
    writeSession(
      claudeDir,
      ALPHA,
      sessionId(14),
      [prompt('legacy mention of widgets', '2026-07-01T00:00:00.000Z')],
      oldSeconds,
    );
    // A session touched recently that still holds one old record and one new.
    writeSession(claudeDir, BETA, sessionId(15), [
      prompt('older mention of widgets', '2026-07-02T00:00:00.000Z'),
      prompt('recent mention of widgets', '2026-08-15T00:00:00.000Z'),
    ]);

    const result = await serviceFor(claudeDir).search({
      query: 'widgets',
      scope: { since: '2026-08-01T00:00:00.000Z' },
    });

    // The stale-mtime session is out of scope entirely; inside the live one,
    // only the record after the cutoff survives.
    expect(result.stats.filesTotal).toBe(1);
    expect(result.hits).toHaveLength(1);
    expect(result.hits[0]!.snippet).toContain('recent mention');
  });

  it('rejects a since it cannot parse rather than searching everything', async () => {
    const claudeDir = newStoreRoot();
    writeSession(claudeDir, ALPHA, sessionId(16), [prompt('anything')]);

    await expect(
      serviceFor(claudeDir).search({ query: 'anything', scope: { since: 'yesterday-ish' } }),
    ).rejects.toBeInstanceOf(SearchParamsError);
  });

  it('refuses a subagent search rather than pretending sidecars were covered', async () => {
    const claudeDir = newStoreRoot();
    writeSession(claudeDir, ALPHA, sessionId(17), [prompt('anything')]);

    await expect(
      serviceFor(claudeDir).search({ query: 'anything', fields: { subagents: true } }),
    ).rejects.toBeInstanceOf(SearchParamsError);
  });
});

describe('SearchService fields', () => {
  it('leaves tool outputs out until asked, then includes them', async () => {
    const claudeDir = newStoreRoot();
    writeSession(claudeDir, ALPHA, sessionId(18), [
      {
        type: 'user',
        uuid: nextUuid(),
        parentUuid: null,
        timestamp: '2026-08-01T00:00:00.000Z',
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ENOTFOUND registry host' }],
        },
      },
    ]);

    const off = await serviceFor(claudeDir).search({ query: 'ENOTFOUND' });
    const on = await serviceFor(claudeDir).search({
      query: 'ENOTFOUND',
      fields: { toolOutputs: true },
    });

    expect(off.hits).toHaveLength(0);
    expect(on.hits).toHaveLength(1);
    expect(on.hits[0]!.field).toBe('tool_output');
  });

  it('drops thinking when the caller turns it off', async () => {
    const claudeDir = newStoreRoot();
    writeSession(claudeDir, ALPHA, sessionId(19), [
      {
        type: 'assistant',
        uuid: nextUuid(),
        parentUuid: null,
        timestamp: '2026-08-01T00:00:00.000Z',
        message: {
          role: 'assistant',
          model: 'claude-x',
          content: [{ type: 'thinking', thinking: 'weighing the tradeoff of memoization' }],
        },
      },
    ]);

    const on = await serviceFor(claudeDir).search({ query: 'memoization' });
    const off = await serviceFor(claudeDir).search({
      query: 'memoization',
      fields: { thinking: false },
    });

    expect(on.hits).toHaveLength(1);
    expect(on.hits[0]!.field).toBe('thinking');
    expect(off.hits).toHaveLength(0);
  });
});

describe('SearchService caps report their own truncation', () => {
  it('caps hits per session and says so', async () => {
    const claudeDir = newStoreRoot();
    const records = Array.from({ length: 12 }, (_unused, i) =>
      prompt(`repeated needle occurrence ${i}`),
    );
    writeSession(claudeDir, ALPHA, sessionId(20), records);

    const capped = await serviceFor(claudeDir).search({
      query: 'needle',
      maxHitsPerSession: 3,
    });

    expect(capped.hits).toHaveLength(3);
    expect(capped.stats.truncated).toBe(true);
    expect(capped.stats.filesScanned).toBe(1);

    const uncapped = await serviceFor(claudeDir).search({
      query: 'needle',
      maxHitsPerSession: 20,
    });
    expect(uncapped.hits).toHaveLength(12);
    expect(uncapped.stats.truncated).toBe(false);
  });

  it('caps total hits, stops scanning, and reports the files it actually reached', async () => {
    const claudeDir = newStoreRoot();
    for (let i = 0; i < 6; i++) {
      writeSession(
        claudeDir,
        ALPHA,
        sessionId(30 + i),
        [prompt(`needle in session ${i}`), prompt(`needle again in session ${i}`)],
        Date.parse(`2026-08-0${i + 1}T00:00:00.000Z`) / 1000,
      );
    }

    const result = await serviceFor(claudeDir).search({ query: 'needle', maxHits: 4 });

    expect(result.hits).toHaveLength(4);
    expect(result.stats.truncated).toBe(true);
    expect(result.stats.filesTotal).toBe(6);
    // Two hits per session, so four hits come from two files, and the scan
    // stops rather than reading the other four.
    expect(result.stats.filesScanned).toBe(2);
    // Newest first: the last-written sessions are the ones reached.
    expect(new Set(result.hits.map((h) => h.sessionId))).toEqual(
      new Set([sessionId(35), sessionId(34)]),
    );
  });

  it('rejects a non-positive cap rather than silently substituting the default', async () => {
    const claudeDir = newStoreRoot();
    writeSession(claudeDir, ALPHA, sessionId(40), [prompt('anything')]);

    await expect(
      serviceFor(claudeDir).search({ query: 'anything', maxHits: 0 }),
    ).rejects.toBeInstanceOf(SearchParamsError);
    await expect(
      serviceFor(claudeDir).search({ query: 'anything', maxHitsPerSession: -1 }),
    ).rejects.toBeInstanceOf(SearchParamsError);
  });

  it('defaults the caps to the published constants', async () => {
    expect(SEARCH_MAX_HITS).toBe(200);
    expect(SEARCH_MAX_HITS_PER_SESSION).toBe(5);
    const claudeDir = newStoreRoot();
    writeSession(
      claudeDir,
      ALPHA,
      sessionId(41),
      Array.from({ length: SEARCH_MAX_HITS_PER_SESSION + 2 }, (_unused, i) =>
        prompt(`needle ${i}`),
      ),
    );

    const result = await serviceFor(claudeDir).search({ query: 'needle' });
    expect(result.hits).toHaveLength(SEARCH_MAX_HITS_PER_SESSION);
    expect(result.stats.truncated).toBe(true);
  });
});

describe('SearchService refuses what it cannot answer honestly', () => {
  it('rejects a cap above the published ceiling rather than scanning unbounded', async () => {
    const claudeDir = newStoreRoot();
    writeSession(claudeDir, ALPHA, sessionId(60), [prompt('anything at all')]);

    await expect(
      serviceFor(claudeDir).search({ query: 'anything', maxHits: SEARCH_MAX_HITS_LIMIT + 1 }),
    ).rejects.toBeInstanceOf(SearchParamsError);
  });

  it('rejects a query that is not a string', async () => {
    const claudeDir = newStoreRoot();
    writeSession(claudeDir, ALPHA, sessionId(61), [prompt('anything at all')]);

    await expect(
      serviceFor(claudeDir).search({ query: 42 as unknown as string }),
    ).rejects.toBeInstanceOf(SearchParamsError);
  });

  it('stops at the time budget and says the answer is truncated', async () => {
    const claudeDir = newStoreRoot();
    for (let n = 0; n < 4; n++) {
      writeSession(claudeDir, ALPHA, sessionId(70 + n), [prompt('zorblat lives here')], 1_700_000_000 + n);
    }
    // A clock that advances a second per reading, so the budget expires after
    // the first session and the scan has to stop where it is.
    let clock = 0;
    const service = serviceFor(claudeDir, {
      timeBudgetMs: 1_500,
      now: () => (clock += 1_000),
    });

    const result = await service.search({ query: 'zorblat' });

    expect(result.stats.truncated).toBe(true);
    expect(result.stats.filesScanned).toBeLessThan(result.stats.filesTotal);
    expect(result.stats.filesTotal).toBe(4);
    expect(result.stats.elapsedMs).toBeGreaterThan(0);
  });
});

describe('SearchService stats', () => {
  it('reports a real elapsed time and a real file total', async () => {
    const claudeDir = newStoreRoot();
    writeSession(claudeDir, ALPHA, sessionId(50), [prompt('one')]);
    writeSession(claudeDir, BETA, sessionId(51), [prompt('two')]);

    const result = await serviceFor(claudeDir).search({ query: 'nothingmatchesthis' });

    expect(result.stats.filesTotal).toBe(2);
    expect(result.stats.filesScanned).toBe(2);
    expect(result.stats.truncated).toBe(false);
    expect(result.stats.elapsedMs).toBeGreaterThanOrEqual(0);
    expect(Number.isInteger(result.stats.elapsedMs)).toBe(true);
  });

  it('answers an empty query with an empty result rather than every record', async () => {
    const claudeDir = newStoreRoot();
    writeSession(claudeDir, ALPHA, sessionId(52), [prompt('anything at all')]);

    const result = await serviceFor(claudeDir).search({ query: '   ' });

    expect(result.hits).toHaveLength(0);
    expect(result.stats.filesScanned).toBe(0);
    expect(result.stats.truncated).toBe(false);
  });
});

describe('SearchService abort', () => {
  it('rejects a superseded search instead of answering a stale query', async () => {
    const claudeDir = newStoreRoot();
    for (let i = 0; i < 5; i++) {
      writeSession(claudeDir, ALPHA, sessionId(60 + i), [prompt(`needle ${i}`)]);
    }
    const controller = new AbortController();
    const service = serviceFor(claudeDir, {
      // Abort as soon as the scan asks what time it is, which it does before
      // every file.
      listSessions: async () => {
        const sessions = await new ClaudeStore({ claudeDir }).listAllSessions();
        controller.abort();
        return sessions;
      },
    });

    await expect(
      service.search({ query: 'needle' }, controller.signal),
    ).rejects.toBeInstanceOf(SearchAbortedError);
  });

  it('completes normally when its signal is never aborted', async () => {
    const claudeDir = newStoreRoot();
    writeSession(claudeDir, ALPHA, sessionId(70), [prompt('needle')]);
    const controller = new AbortController();

    const result = await serviceFor(claudeDir).search({ query: 'needle' }, controller.signal);

    expect(result.hits).toHaveLength(1);
  });
});
