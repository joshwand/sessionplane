// The walk and the ranking behind files.search, against a real directory tree.
// Nothing here is mocked: the point of moving the search into the daemon is
// that it reads a real working directory, so the tests read one too.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  FILE_SEARCH_LIMIT,
  FileIndex,
  listFiles,
  normalizeFileQuery,
  rankFileMatches,
} from '../src/file-search.js';

const fixtureRoot = realpathSync(mkdtempSync(join(tmpdir(), 'sessionplane-file-search-')));
const PROJECT = join(fixtureRoot, 'project');

/** Every file in the fixture project, relative to it. */
const PROJECT_FILES = [
  'README.md',
  'src/chat-panel.ts',
  'src/chat.ts',
  'src/deep/nested/chat-helper.ts',
  'src/index.ts',
  'test/chat-panel.test.ts',
];

/** Files under directories the walk is expected to refuse to enter. */
const SKIPPED_FILES = ['node_modules/pkg/chat.ts', '.git/objects/chat'];

function write(relative: string): void {
  const path = join(PROJECT, relative);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, relative);
}

beforeAll(() => {
  for (const relative of [...PROJECT_FILES, ...SKIPPED_FILES]) write(relative);
});

afterAll(() => {
  rmSync(fixtureRoot, { recursive: true, force: true });
});

describe('listFiles', () => {
  it('lists every file under the root, relative to it', async () => {
    const { relatives, truncated } = await listFiles(PROJECT);
    expect([...relatives].sort()).toEqual([...PROJECT_FILES].sort());
    expect(truncated).toBe(false);
  });

  it('does not walk into .git or node_modules', async () => {
    const { relatives } = await listFiles(PROJECT);
    expect(relatives.some((r) => r.startsWith('node_modules/'))).toBe(false);
    expect(relatives.some((r) => r.startsWith('.git/'))).toBe(false);
  });

  it('stops at the scan limit and says the listing is partial', async () => {
    const listing = await listFiles(PROJECT, 2);
    expect(listing.relatives).toHaveLength(2);
    expect(listing.truncated).toBe(true);
  });

  it('lists the files nearest the root first, so a cut-short walk keeps them', async () => {
    const { relatives } = await listFiles(PROJECT);
    expect(relatives[0]).toBe('README.md');
    expect(relatives.indexOf('src/chat.ts')).toBeLessThan(
      relatives.indexOf('src/deep/nested/chat-helper.ts'),
    );
  });

  it('answers with nothing for a directory that is not there', async () => {
    const listing = await listFiles(join(fixtureRoot, 'no-such-directory'));
    expect(listing).toEqual({ relatives: [], truncated: false });
  });

  it('neither offers nor follows a symlink', async () => {
    const linked = join(fixtureRoot, 'linked');
    mkdirSync(linked, { recursive: true });
    writeFileSync(join(linked, 'chat-linked.ts'), 'linked');
    const root = join(fixtureRoot, 'with-links');
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, 'real.ts'), 'real');
    symlinkSync(linked, join(root, 'link-to-dir'));
    symlinkSync(join(linked, 'chat-linked.ts'), join(root, 'link-to-file.ts'));
    const { relatives } = await listFiles(root);
    expect(relatives).toEqual(['real.ts']);
  });
});

describe('normalizeFileQuery', () => {
  it('drops a leading @, trims, and squares the separators', () => {
    expect(normalizeFileQuery('  @src\\chat  ')).toBe('src/chat');
  });
});

describe('rankFileMatches', () => {
  async function search(query: string, limit?: number) {
    const listing = await listFiles(PROJECT);
    return rankFileMatches(PROJECT, listing, query, limit === undefined ? {} : { limit });
  }

  it('returns absolute paths beside the cwd-relative ones', async () => {
    const { files } = await search('index');
    expect(files[0]).toEqual({
      path: join(PROJECT, 'src/index.ts'),
      relative: 'src/index.ts',
      name: 'index.ts',
    });
  });

  it('orders equally good matches by path length, nearest the root first', async () => {
    const { files } = await search('chat');
    expect(files.map((f) => f.relative)).toEqual([
      'src/chat.ts',
      'src/chat-panel.ts',
      'test/chat-panel.test.ts',
      'src/deep/nested/chat-helper.ts',
    ]);
  });

  it('matches the whole file name when the query is one', async () => {
    const { files } = await search('chat-panel.ts');
    expect(files.map((f) => f.relative)).toEqual(['src/chat-panel.ts']);
  });

  it('matches a query with a directory part against the whole relative path', async () => {
    const { files } = await search('nested/chat');
    expect(files.map((f) => f.relative)).toEqual(['src/deep/nested/chat-helper.ts']);
  });

  it('ignores case and a leading @', async () => {
    const { files } = await search('@CHAT-PANEL.TS');
    expect(files[0]?.relative).toBe('src/chat-panel.ts');
  });

  it('offers everything for an empty query, shortest path first', async () => {
    const { files } = await search('');
    expect(files).toHaveLength(PROJECT_FILES.length);
    expect(files[0]?.relative).toBe('README.md');
  });

  it('answers nothing for a query no file matches', async () => {
    const { files, truncated } = await search('no-such-file');
    expect(files).toEqual([]);
    expect(truncated).toBe(false);
  });

  it('caps at the limit and marks the answer truncated', async () => {
    const { files, truncated, limit } = await search('chat', 2);
    expect(files).toHaveLength(2);
    expect(truncated).toBe(true);
    expect(limit).toBe(2);
  });

  it('defaults to the protocol limit', async () => {
    const { limit } = await search('chat');
    expect(limit).toBe(FILE_SEARCH_LIMIT);
  });

  it('reports a cut-short walk as truncated even when few matched', () => {
    const result = rankFileMatches(
      PROJECT,
      { relatives: ['src/chat.ts'], truncated: true },
      'chat',
    );
    expect(result.files).toHaveLength(1);
    expect(result.truncated).toBe(true);
  });
});

describe('FileIndex', () => {
  it('reuses a listing within the ttl and re-walks after it', async () => {
    const root = join(fixtureRoot, 'cached');
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, 'first.ts'), 'first');
    let now = 1_000;
    const index = new FileIndex(5_000, () => now);

    expect((await index.search(root, '')).files.map((f) => f.name)).toEqual(['first.ts']);
    writeFileSync(join(root, 'second.ts'), 'second');
    // Still inside the ttl: the answer comes from the listing already taken.
    expect((await index.search(root, '')).files.map((f) => f.name)).toEqual(['first.ts']);

    now += 5_001;
    expect((await index.search(root, '')).files.map((f) => f.name).sort()).toEqual([
      'first.ts',
      'second.ts',
    ]);
  });

  it('walks again after the cached listing is dropped', async () => {
    const root = join(fixtureRoot, 'invalidated');
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, 'first.ts'), 'first');
    const index = new FileIndex(5_000, () => 1_000);
    await index.search(root, '');
    writeFileSync(join(root, 'second.ts'), 'second');
    index.invalidate(root);
    expect((await index.search(root, '')).files).toHaveLength(2);
  });

  it('walks a directory once when several queries arrive before the walk finishes', async () => {
    const root = join(fixtureRoot, 'concurrent');
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, 'first.ts'), 'first');
    const index = new FileIndex(5_000, () => 1_000);
    const [a, b] = await Promise.all([index.listing(root), index.listing(root)]);
    // The same listing object means the second caller joined the first walk
    // rather than starting one of its own.
    expect(a).toBe(b);
  });

  it('drops the least recently walked directory once the cache is full', async () => {
    const roots = ['keep-a', 'keep-b', 'keep-c'].map((name) => {
      const root = join(fixtureRoot, name);
      mkdirSync(root, { recursive: true });
      writeFileSync(join(root, `${name}.ts`), name);
      return root;
    });
    let now = 1_000;
    const index = new FileIndex(5_000, () => now, 2);
    for (const root of roots) await index.listing(root);
    // The first root fell out of the cache, so its next listing is a fresh
    // walk that picks up a file written since.
    writeFileSync(join(roots[0] as string, 'added.ts'), 'added');
    expect((await index.listing(roots[0] as string)).relatives.sort()).toEqual([
      'added.ts',
      'keep-a.ts',
    ]);
    // The most recent one is still cached, so its own new file is not seen yet.
    writeFileSync(join(roots[2] as string, 'unseen.ts'), 'unseen');
    now += 1;
    expect((await index.listing(roots[2] as string)).relatives).toEqual(['keep-c.ts']);
  });

  it('keeps one listing per directory', async () => {
    const a = join(fixtureRoot, 'index-a');
    const b = join(fixtureRoot, 'index-b');
    mkdirSync(a, { recursive: true });
    mkdirSync(b, { recursive: true });
    writeFileSync(join(a, 'a-only.ts'), 'a');
    writeFileSync(join(b, 'b-only.ts'), 'b');
    const index = new FileIndex(5_000, () => 1_000);
    expect((await index.search(a, '')).files.map((f) => f.name)).toEqual(['a-only.ts']);
    expect((await index.search(b, '')).files.map((f) => f.name)).toEqual(['b-only.ts']);
  });
});
