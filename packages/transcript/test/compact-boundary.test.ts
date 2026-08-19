import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { loadSessionItems, streamParsedLines } from '../src/session.js';
import { activeChain, buildTree } from '../src/tree.js';
import type { ParsedLine } from '../src/parser.js';

const fixture = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'compact-boundary.jsonl');

const PRE_USER = 'aaaaaaaa-0000-4000-8000-00000000000a';
const PRE_ASSISTANT = 'bbbbbbbb-0000-4000-8000-00000000000b';
const BOUNDARY = 'cccccccc-0000-4000-8000-00000000000c';
const SUMMARY = 'dddddddd-0000-4000-8000-00000000000d';
const POST_USER = 'eeeeeeee-0000-4000-8000-00000000000e';
const POST_ASSISTANT = 'ffffffff-0000-4000-8000-00000000000f';

async function readTree(path: string) {
  const lines: ParsedLine[] = [];
  for await (const parsed of streamParsedLines(path)) lines.push(parsed);
  return buildTree(lines);
}

describe('pre-compaction history survives a /compact boundary', () => {
  it('keeps pre-compaction records on the active chain', async () => {
    const tree = await readTree(fixture);
    expect(tree.roots).toEqual([PRE_USER]);
    expect(activeChain(tree).map((r) => r.line.uuid)).toEqual([
      PRE_USER,
      PRE_ASSISTANT,
      BOUNDARY,
      SUMMARY,
      POST_USER,
      POST_ASSISTANT,
    ]);
  });

  it('reduces to pre-compaction items, the compaction summary, then post-compaction items', async () => {
    const items = await loadSessionItems(fixture);
    expect(items.map((i) => i.kind)).toEqual([
      'user',
      'assistant-text',
      'compaction',
      'user',
      'assistant-text',
    ]);
    const texts = items.map((i) =>
      i.kind === 'compaction' ? i.summary : ((i as { text?: string }).text ?? ''),
    );
    expect(texts[0]).toBe('pre-compaction question');
    expect(texts[1]).toBe('pre-compaction answer');
    expect(texts[2]).toContain('continued from a previous conversation');
    expect(texts[3]).toBe('post-compaction question');
    expect(texts[4]).toBe('post-compaction answer');
  });
});
