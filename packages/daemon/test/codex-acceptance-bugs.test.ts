import { expect, it, vi } from 'vitest';
import type { Session } from '@sessionplane/protocol';
import { codexItemToChatItem } from '../src/codex-items.js';
import { searchCodexSession } from '../src/codex-search.js';
import { CodexTaskTracker } from '../src/codex-session-features.js';

it('maps multi-file patches, rename targets, and non-unified patch fallback', () => {
  expect(codexItemToChatItem({ type: 'fileChange', id: 'edit', status: 'completed', changes: [
    { path: '/repo/a', kind: { type: 'update', move_path: '/repo/b' }, diff: '--- a\n+++ b\n@@ -1 +1,2 @@\n-old\n+new\n+extra\n' },
    { path: '/repo/c', kind: { type: 'add' }, diff: 'plain new file\n' },
  ] })).toMatchObject({ kind: 'tool', status: 'ok', files: [
    { filePath: '/repo/b', previousPath: '/repo/a', changeKind: 'update', structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, lines: ['-old', '+new', '+extra'] }] },
    { filePath: '/repo/c', changeKind: 'add', structuredPatch: [], diffText: 'plain new file\n' },
  ] });
});

it('maps activity into addressable lanes and tracks lifecycle state', () => {
  const tracker = new CodexTaskTracker();
  for (const [kind, status, state] of [['started', 'pending', 'running'], ['interacted', 'pending', 'running'], ['completed', 'ok', 'ok'], ['interrupted', 'error', 'stopped']]) {
    const raw = { type: 'subAgentActivity', id: 'activity', agentThreadId: 'child', agentPath: '/root/reviewer', kind };
    expect(codexItemToChatItem(raw)).toMatchObject({ kind: 'subagent', agentId: 'child', description: '/root/reviewer', status });
    expect(tracker.update(raw)).toMatchObject([{ taskId: 'child', state }]);
  }
});

const session = { sessionId: 'thread', title: 'Session', project: { rootPath: '/repo', name: 'repo' }, provider: 'codex' } as Session;
it('searches older pages and returns real message IDs for jumping', async () => {
  const request = vi.fn().mockResolvedValueOnce({ data: [{ item: { type: 'agentMessage', id: 'recent', text: 'no match' } }], nextCursor: 'older' })
    .mockResolvedValueOnce({ data: [{ item: { type: 'agentMessage', id: 'old', text: 'The NEEDLE is here' } }] });
  const result = await searchCodexSession(request, session, { query: 'needle' });
  expect(request).toHaveBeenLastCalledWith('thread/items/list', { threadId: 'thread', cursor: 'older', limit: 200, sortDirection: 'desc' });
  expect(result.hits).toMatchObject([{ uuid: 'old', sessionId: 'thread', ranges: [[4, 6]], cursor: 'older' }]);
  expect(result.stats.truncated).toBe(false);
});
it('reports capped results and stops repeated cursors', async () => {
  const request = vi.fn().mockResolvedValue({ data: [{ item: { type: 'agentMessage', id: 'a', text: 'needle' } }], nextCursor: 'same' });
  expect((await searchCodexSession(request, session, { query: 'needle', maxHits: 1 })).stats.truncated).toBe(true);
  request.mockClear();
  expect((await searchCodexSession(request, session, { query: 'absent' })).stats.truncated).toBe(true);
  expect(request).toHaveBeenCalledTimes(2);
});
it('honors cancellation before issuing history requests', async () => {
  const controller = new AbortController(); controller.abort();
  const request = vi.fn();
  await expect(searchCodexSession(request, session, { query: 'needle' }, controller.signal)).rejects.toThrow('superseded');
  expect(request).not.toHaveBeenCalled();
});
