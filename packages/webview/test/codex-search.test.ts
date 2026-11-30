import { expect, it } from 'vitest';
import type { SearchHit } from '@sessionplane/protocol';
import { applySearchMessage, searchRows, startSearch } from '../src/sidebar/model.js';
const hit = (id: string, provider: 'claude' | 'codex'): SearchHit => ({ sessionId: id, provider, projectPath: '/tmp', sessionTitle: id, uuid: 'u', field: 'user', snippet: 'query', ranges: [[0, 5]], cursor: '0', score: 1 });
it('segments Codex and Claude results and preserves provider-failure warnings', () => {
  const started = startSearch({ requestId: '1', query: 'query', scope: 'all' });
  const ready = applySearchMessage(started, { type: 'searchResults', requestId: '1', query: 'query', hits: [hit('c', 'codex'), hit('a', 'claude')], stats: { filesScanned: 2, filesTotal: 2, elapsedMs: 1, truncated: true }, warnings: ['Codex search is unavailable.'] })!;
  const rows = searchRows(ready);
  expect(rows.filter((row) => row.kind === 'message').map((row) => row.text)).toEqual(['Claude', 'Codex']);
  expect(rows.filter((row) => row.kind === 'hit-session').map((row) => row.sessionId)).toEqual(['a', 'c']);
  expect(rows.find((row) => row.kind === 'search-footer')).toMatchObject({ note: 'Codex search is unavailable.' });
});
