import type { ChatItem } from '@sessionplane/protocol';
import { codexItemToChatItem } from './codex-items.js';

export type CodexRequest = (method: string, params: unknown) => Promise<unknown>;
export async function loadCodexPage(request: CodexRequest, threadId: string, cursor?: string, limit = 200): Promise<{items: ChatItem[]; earlierCursor?: string}> {
  if (!Number.isInteger(limit) || limit < 1 || limit > 10_000) throw new Error('lines must be an integer between 1 and 10000');
  const result = (await request('thread/items/list', { threadId, ...(cursor === undefined ? {} : { cursor }), limit, sortDirection: 'desc' }) ?? {}) as {
    data?: {turnId: string; item: unknown}[]; nextCursor?: string | null;
  };
  return { items: (Array.isArray(result.data) ? result.data : []).filter(entry => entry && typeof entry === 'object' && 'item' in entry).map(entry => codexItemToChatItem(entry.item)).reverse(),
    ...(result.nextCursor ? { earlierCursor: result.nextCursor } : {}) };
}
