import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { ChatItem } from '@vsagent/protocol';

import { loadSessionItems, loadSubagents } from '../src/session.js';

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

function byKind(items: ChatItem[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) counts[item.kind] = (counts[item.kind] ?? 0) + 1;
  return counts;
}

describe('reduce over real (scrubbed) transcripts', () => {
  it('reduces a session with compaction and file edits', async () => {
    const items = await loadSessionItems(join(fixturesDir, 'compaction-and-patch.jsonl'));
    const counts = byKind(items);
    expect(counts['compaction'] ?? 0).toBeGreaterThan(0);
    expect(counts['tool'] ?? 0).toBeGreaterThan(0);
    expect(counts['assistant-text'] ?? 0).toBeGreaterThan(0);

    const withPatch = items.filter(
      (i) => i.kind === 'tool' && (i.file?.structuredPatch?.length ?? 0) > 0,
    );
    expect(withPatch.length).toBeGreaterThan(0);
  });

  it('pairs tool results: nearly all tool items on the active chain resolve', async () => {
    const items = await loadSessionItems(join(fixturesDir, 'compaction-and-patch.jsonl'));
    const tools = items.filter((i) => i.kind === 'tool');
    expect(tools.length).toBeGreaterThan(10);
    // Interrupted turns legitimately leave a tool_use without a result, so a
    // small residue of pending items is expected in real data.
    const resolved = tools.filter((t) => t.kind === 'tool' && t.status !== 'pending');
    expect(resolved.length / tools.length).toBeGreaterThan(0.9);
  });

  it('stitches subagents by toolUseId', async () => {
    const path = join(fixturesDir, 'forked.jsonl');
    const subagents = await loadSubagents(path);
    expect(subagents.size).toBeGreaterThan(0);

    const items = await loadSessionItems(path);
    const subItems = items.filter((i) => i.kind === 'subagent');
    expect(subItems.length).toBeGreaterThan(0);
    for (const sub of subItems) {
      if (sub.kind !== 'subagent') continue;
      expect(sub.agentType.length).toBeGreaterThan(0);
      expect(sub.items.length).toBeGreaterThan(0);
    }
  });

  it('tolerates sidecar subagents whose Task calls are not in the main transcript', async () => {
    // This fixture's subagents dir belongs to Task calls made from a different
    // session; the reducer must not crash or invent items for them.
    const path = join(fixturesDir, 'subagents.jsonl');
    const subagents = await loadSubagents(path);
    expect(subagents.size).toBe(2);
    const items = await loadSessionItems(path);
    expect(items.length).toBeGreaterThan(0);
  });

  it('reduces a forked transcript (duplicated uuids) without duplication in the chain', async () => {
    const items = await loadSessionItems(join(fixturesDir, 'forked.jsonl'));
    const ids = items.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(items.length).toBeGreaterThan(10);
  });

  it('every fixture reduces without throwing and yields ordered timestamps where present', async () => {
    for (const name of ['compaction-and-patch', 'subagents', 'forked']) {
      const items = await loadSessionItems(join(fixturesDir, `${name}.jsonl`));
      expect(items.length).toBeGreaterThan(0);
      // Chronological order along the active chain.
      const stamps = items
        .filter((i) => i.kind === 'user' || i.kind === 'assistant-text')
        .map((i) => i.timestamp)
        .filter((t): t is string => t !== undefined);
      // Wall-clock skew of a few ms between concurrent writes is normal; only
      // flag genuinely out-of-order chains.
      for (let i = 1; i < stamps.length; i++) {
        const prev = Date.parse(stamps[i - 1]!);
        const curr = Date.parse(stamps[i]!);
        expect(curr).toBeGreaterThanOrEqual(prev - 5000);
      }
    }
  });
});
