// What the @-mention picker's file search does with a query: which glob it
// searches with, which candidates survive, in what order, and how it says the
// list was cut short.

import { describe, expect, it } from 'vitest';

import {
  FILE_SEARCH_LIMIT,
  excludeGlob,
  fileSearchGlob,
  normalizeFileQuery,
  rankFileMatches,
  type FileCandidate,
} from '../src/file-search.js';

function candidate(relative: string): FileCandidate {
  return { path: `/work/${relative}`, relative };
}

describe('the glob a query is searched with', () => {
  it('matches the name anywhere for a plain query', () => {
    expect(fileSearchGlob('panel')).toBe('**/*panel*');
  });

  it('searches on the last segment only, since a glob star does not cross a slash', () => {
    expect(fileSearchGlob('src/chat')).toBe('**/*chat*');
  });

  it('searches everything for an empty query', () => {
    expect(fileSearchGlob('')).toBe('**/*');
    expect(fileSearchGlob('  ')).toBe('**/*');
  });

  it('cuts the segment at the first glob metacharacter rather than dropping it', () => {
    // Stripping the bracket would search for "a1", which no file is named.
    expect(fileSearchGlob('a[1]')).toBe('**/*a*');
    expect(fileSearchGlob('foo*bar')).toBe('**/*foo*');
  });

  it('asks for no search at all when the segment cuts to nothing', () => {
    // "**/*" here fetched the whole candidate ceiling for a query that ranking
    // then scored to zero matches, since no file name contains "*".
    expect(fileSearchGlob('*.ts')).toBeUndefined();
    expect(fileSearchGlob('src/?')).toBeUndefined();
  });

  it('still searches a query that only names a directory', () => {
    expect(fileSearchGlob('src/')).toBe('**/*');
  });

  it('reads the query the way the picker means it', () => {
    expect(normalizeFileQuery('@src\\chat ')).toBe('src/chat');
  });
});

describe('excludes handed to the search', () => {
  it('merges the enabled keys of every settings section', () => {
    const glob = excludeGlob({ '**/node_modules': true }, { '**/dist': true });
    expect(glob).toBe('{**/node_modules,**/dist}');
  });

  it('leaves out disabled keys and conditional ones this cannot evaluate', () => {
    expect(excludeGlob({ '**/dist': true, '**/out': false, '**/*.js': { when: '$(basename).ts' } })).toBe(
      '{**/dist}',
    );
  });

  it('returns nothing when no key is enabled, leaving findFiles on its own default', () => {
    expect(excludeGlob({}, { '**/out': false })).toBeUndefined();
  });
});

describe('ranking the candidates', () => {
  it('puts an exact name first, then a prefix, then a name match, then a path match', () => {
    const result = rankFileMatches(
      [
        candidate('src/deep/nested/has-panel-inside/other.ts'),
        candidate('src/chat-panel-extra.ts'),
        candidate('src/panel.ts'),
        candidate('src/panel-view.ts'),
      ],
      'panel',
    );
    expect(result.files.map((file) => file.relative)).toEqual([
      'src/panel.ts',
      'src/panel-view.ts',
      'src/chat-panel-extra.ts',
      'src/deep/nested/has-panel-inside/other.ts',
    ]);
  });

  it('matches a query with a directory in it against the whole relative path', () => {
    const result = rankFileMatches(
      [candidate('packages/webview/src/chat.ts'), candidate('packages/extension/src/chat.ts')],
      'extension/src/chat',
    );
    expect(result.files.map((file) => file.relative)).toEqual(['packages/extension/src/chat.ts']);
  });

  it('drops candidates the query does not match at all', () => {
    const result = rankFileMatches([candidate('src/tree.ts')], 'panel');
    expect(result.files).toEqual([]);
    expect(result.truncated).toBe(false);
  });

  it('offers the file name apart from its directory', () => {
    const result = rankFileMatches([candidate('src/chat-panel.ts')], 'panel');
    expect(result.files[0]).toEqual({
      path: '/work/src/chat-panel.ts',
      relative: 'src/chat-panel.ts',
      name: 'chat-panel.ts',
    });
  });

  it('caps the answer and says it dropped matches', () => {
    const many = Array.from({ length: FILE_SEARCH_LIMIT + 5 }, (_unused, index) =>
      candidate(`src/panel-${String(index).padStart(3, '0')}.ts`),
    );
    const result = rankFileMatches(many, 'panel');
    expect(result.files).toHaveLength(FILE_SEARCH_LIMIT);
    expect(result.limit).toBe(FILE_SEARCH_LIMIT);
    expect(result.truncated).toBe(true);
  });

  it('honors a caller-supplied cap', () => {
    const result = rankFileMatches(
      [candidate('a-panel.ts'), candidate('b-panel.ts'), candidate('c-panel.ts')],
      'panel',
      { limit: 2 },
    );
    expect(result.files).toHaveLength(2);
    expect(result.truncated).toBe(true);
  });

  it('reports truncation when the search itself stopped early, even with few matches', () => {
    const result = rankFileMatches([candidate('src/panel.ts')], 'panel', {
      candidatesTruncated: true,
    });
    expect(result.files).toHaveLength(1);
    expect(result.truncated).toBe(true);
  });

  it('keeps everything for an empty query, shortest path first', () => {
    const result = rankFileMatches(
      [candidate('src/deep/thing.ts'), candidate('a.ts'), candidate('b.ts')],
      '',
    );
    expect(result.files.map((file) => file.relative)).toEqual([
      'a.ts',
      'b.ts',
      'src/deep/thing.ts',
    ]);
  });

  it('matches a Windows-style candidate against a query with a directory part', () => {
    // asRelativePath hands back the platform separator, so on Windows the
    // candidate arrives with backslashes while the query is already
    // normalized. Matching them raw finds nothing.
    const windows: FileCandidate = {
      path: 'C:\\work\\src\\chat-panel.ts',
      relative: 'src\\chat-panel.ts',
    };
    const result = rankFileMatches([windows], 'src/chat');
    expect(result.files).toHaveLength(1);
    expect(result.files[0]?.name).toBe('chat-panel.ts');
  });

  it('ranks the same query the same way twice, breaking ties alphabetically', () => {
    const candidates = [candidate('z/panel.ts'), candidate('a/panel.ts')];
    expect(rankFileMatches(candidates, 'panel').files.map((file) => file.relative)).toEqual([
      'a/panel.ts',
      'z/panel.ts',
    ]);
  });
});
