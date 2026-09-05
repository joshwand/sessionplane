import type { SearchHit } from '@vsagent/protocol';
import type { CodexRequest } from './codex-history.js';
import { SearchAbortedError, type SearchParams, type SearchResult } from './search.js';

/** Codex returns thread snippets, not item ids; those hits open the thread without an invented jump target. */
export async function searchCodex(request: CodexRequest, params: SearchParams, signal?: AbortSignal): Promise<SearchResult> {
  const started = Date.now();
  const hits: SearchHit[] = [];
  const cap = params.maxHits ?? 200;
  let cursor: string | undefined;
  let scanned = 0;
  let truncated = false;
  const seen = new Set<string>();
  if (params.query.trim()) do {
    if (signal?.aborted) throw new SearchAbortedError();
    const page = await request('thread/search', { searchTerm: params.query, limit: Math.min(cap, 100), ...(cursor ? {cursor} : {}) }) as {
      data?: {thread: {id: string; cwd: string; name?: string | null; preview?: string; updatedAt?: number}; snippet: string}[]; nextCursor?: string | null;
    };
    if (signal?.aborted) throw new SearchAbortedError();
    let consumed = 0;
    for (const {thread, snippet} of page.data ?? []) {
      consumed++;
      scanned++;
      if (seen.has(thread.id)) continue;
      seen.add(thread.id);
      if (params.scope?.projectPath !== undefined && params.scope.projectPath !== thread.cwd) continue;
      if (params.scope?.sessionIds && !params.scope.sessionIds.includes(thread.id)) continue;
      if (params.scope?.since && (thread.updatedAt ?? 0) * 1000 < Date.parse(params.scope.since)) continue;
      const start = snippet.toLowerCase().indexOf(params.query.toLowerCase());
      hits.push({ provider: 'codex', sessionId: thread.id, projectPath: thread.cwd, sessionTitle: thread.name ?? thread.preview ?? thread.id,
        uuid: '', field: 'assistant', snippet, ranges: start < 0 ? [] : [[start, params.query.length]], cursor: '', score: 0 });
      if (hits.length >= cap) break;
    }
    const next = page.nextCursor ?? undefined;
    truncated = next !== undefined || consumed < (page.data?.length ?? 0);
    if (next === cursor) break;
    cursor = next;
  } while (cursor !== undefined && hits.length < cap && Date.now() - started < 5000);
  return { hits, stats: {filesScanned: scanned, filesTotal: scanned, elapsedMs: Date.now() - started, truncated} };
}
export function mergeProviderSearch(claude: SearchResult, codex: SearchResult, cap = 200): SearchResult {
  // Keep each provider's native ordering, reserving space for both providers.
  const codexLimit = Math.min(codex.hits.length, Math.ceil(cap / 2));
  const claudeHits = claude.hits.slice(0, cap - codexLimit);
  const codexHits = codex.hits.slice(0, cap - claudeHits.length);
  return {hits: [...claudeHits.map(hit => ({...hit, provider: 'claude' as const})), ...codexHits], stats: {
    filesScanned: claude.stats.filesScanned + codex.stats.filesScanned, filesTotal: claude.stats.filesTotal + codex.stats.filesTotal,
    elapsedMs: Math.max(claude.stats.elapsedMs, codex.stats.elapsedMs),
    truncated: claude.stats.truncated || codex.stats.truncated || claudeHits.length < claude.hits.length || codexHits.length < codex.hits.length,
  }};
}
