import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { ChatItem } from '@sessionplane/protocol';

import { loadSessionItems, loadSubagents } from '../src/session.js';
import { ChainReducer, type SubagentSource } from '../src/reduce.js';
import { summarizeChain } from '../src/summary.js';
import { parseLine } from '../src/parser.js';
import { activeChain, activeLeaf, buildTree, isRecordLine, type RecordLine } from '../src/tree.js';

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

const COMPACTION_AND_PATCH_LEAF_UUID = '615fb6bf-e6d2-4e53-b58e-dd1188eb7935';

function byKind(items: ChatItem[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) counts[item.kind] = (counts[item.kind] ?? 0) + 1;
  return counts;
}

describe('reduce over real (scrubbed) transcripts', () => {
  it('reduces a session with compaction and file edits', async () => {
    const items = await loadSessionItems(join(fixturesDir, 'compaction-and-patch.jsonl'));
    const counts = byKind(items);
    // The only compaction in this session sits on an abandoned branch (a dead-end
    // leaf off the pre-compaction history), so the active chain renders none.
    const rawRecords = readFileSync(join(fixturesDir, 'compaction-and-patch.jsonl'), 'utf8')
      .split('\n')
      .filter((l) => l.length > 0)
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(
      rawRecords.some((r) => r['type'] === 'system' && r['subtype'] === 'compact_boundary'),
    ).toBe(true);
    expect(rawRecords.some((r) => r['isCompactSummary'] === true)).toBe(true);
    const tree = buildTree(
      rawRecords.map((r) => parseLine(JSON.stringify(r))).filter(isRecordLine),
    );
    expect(activeLeaf(tree)).toBe(COMPACTION_AND_PATCH_LEAF_UUID);
    expect(rawRecords[763 - 1]?.['uuid']).toBe(COMPACTION_AND_PATCH_LEAF_UUID);
    expect(counts['compaction'] ?? 0).toBe(0);
    expect(items.length).toBe(182);
    expect(counts['tool'] ?? 0).toBeGreaterThan(0);
    expect(counts['assistant-text'] ?? 0).toBeGreaterThan(0);

    const withPatch = items.filter(
      (i) => i.kind === 'tool' && (i.file?.structuredPatch?.length ?? 0) > 0,
    );
    expect(withPatch.length).toBeGreaterThan(0);
  });

  it('renders the compaction that sits on the active chain of a forked session', async () => {
    const items = await loadSessionItems(join(fixturesDir, 'forked.jsonl'));
    const counts = byKind(items);
    expect(counts['compaction'] ?? 0).toBeGreaterThan(0);
    expect(counts['compaction']).toBe(1);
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

describe('meta user records (CC injections) are not conversation turns', () => {
  /**
   * uuids of the isMeta records on a fixture's active chain — the chain the
   * reducer is actually fed. Reading them off the raw file instead would count
   * records on abandoned branches, which a forked transcript drops anyway, and
   * the absence assertions below would then hold for the wrong reason.
   */
  function metaUuids(name: string): string[] {
    const records: RecordLine[] = [];
    for (const line of readFileSync(join(fixturesDir, name), 'utf8').split('\n')) {
      if (line.length === 0) continue;
      const parsed = parseLine(line);
      if (parsed !== null && isRecordLine(parsed)) records.push(parsed);
    }
    return activeChain(buildTree(records))
      .filter((r) => r.kind === 'user' && r.line.isMeta === true)
      .map((r) => r.line.uuid)
      .filter((uuid): uuid is string => uuid !== undefined);
  }

  it('drops the local-command caveat and usage-limit meta records in forked.jsonl', async () => {
    const meta = metaUuids('forked.jsonl');
    expect(meta).toHaveLength(3);

    const items = await loadSessionItems(join(fixturesDir, 'forked.jsonl'));
    const userIds = new Set(items.filter((i) => i.kind === 'user').map((i) => i.id));
    for (const uuid of meta) expect(userIds.has(uuid)).toBe(false);
    // No item of any kind stands in for a meta record either.
    const allIds = new Set(items.map((i) => i.id));
    for (const uuid of meta) expect(allIds.has(uuid)).toBe(false);

    // Pinned so a regression that re-admits the meta family is loud.
    expect(items).toHaveLength(225);
    expect(byKind(items)).toEqual({
      user: 47,
      system: 7,
      'assistant-text': 68,
      tool: 99,
      subagent: 3,
      compaction: 1,
    });
  });

  it('drops the caveat record in subagents.jsonl', async () => {
    const meta = metaUuids('subagents.jsonl');
    expect(meta).toHaveLength(1);

    const items = await loadSessionItems(join(fixturesDir, 'subagents.jsonl'));
    const allIds = new Set(items.map((i) => i.id));
    for (const uuid of meta) expect(allIds.has(uuid)).toBe(false);

    // Before the fix: 6 items, 4 of them user messages.
    expect(items).toHaveLength(5);
    expect(byKind(items)).toEqual({ user: 3, 'assistant-text': 1, tool: 1 });
  });
});

describe('meta user records fed to ChainReducer', () => {
  function record(obj: object) {
    const parsed = parseLine(JSON.stringify(obj));
    if (parsed === null || !isRecordLine(parsed)) throw new Error('fixture line is not a record');
    return parsed;
  }

  it('emits nothing for a meta record whose content is a plain string', () => {
    const reducer = new ChainReducer();
    const { appended } = reducer.feed(
      record({
        type: 'user',
        uuid: 'm1',
        isMeta: true,
        message: {
          role: 'user',
          content: '[Image: original 2704x1756, displayed at 2000x1299]',
        },
      }),
    );
    expect(appended).toEqual([]);
    expect(reducer.items).toEqual([]);
  });

  it('emits nothing for a meta record whose content is a text block array', () => {
    const reducer = new ChainReducer();
    reducer.feed(
      record({
        type: 'user',
        uuid: 'm2',
        isMeta: true,
        message: {
          role: 'user',
          content: [{ type: 'text', text: 'Base directory for this skill: /tmp/skill' }],
        },
      }),
    );
    expect(reducer.items).toEqual([]);
  });

  it('drops a skill-preamble meta record between two typed turns', () => {
    const reducer = new ChainReducer();
    reducer.feed(
      record({ type: 'user', uuid: 'u1', message: { role: 'user', content: 'run the skill' } }),
    );
    reducer.feed(
      record({
        type: 'user',
        uuid: 'sp1',
        parentUuid: 'u1',
        isMeta: true,
        message: {
          role: 'user',
          content: [{ type: 'text', text: 'Base directory for this skill: /tmp/skill\n\nSteps follow.' }],
        },
      }),
    );
    reducer.feed(
      record({ type: 'user', uuid: 'u2', parentUuid: 'sp1', message: { role: 'user', content: 'thanks' } }),
    );
    expect(reducer.items.map((i) => i.id)).toEqual(['u1', 'u2']);
  });

  it('withholds the bubble but still resolves a tool_result riding on a meta record', () => {
    const reducer = new ChainReducer();
    reducer.feed(
      record({
        type: 'assistant',
        uuid: 'a1',
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }],
        },
      }),
    );
    const { appended, updated } = reducer.feed(
      record({
        type: 'user',
        uuid: 'm3',
        isMeta: true,
        message: {
          role: 'user',
          content: [
            { type: 'tool_result', tool_use_id: 't1', content: 'done' },
            { type: 'text', text: 'hook feedback nobody typed' },
          ],
        },
      }),
    );
    expect(appended).toEqual([]);
    expect(updated).toHaveLength(1);
    const items = reducer.items;
    expect(items).toHaveLength(1);
    expect(items[0]?.kind === 'tool' && items[0].status).toBe('ok');
    expect(items[0]?.kind === 'tool' && items[0].result?.text).toBe('done');
  });

  it('does not spend the inline-image budget on a meta record', () => {
    // A 1x1 PNG on a meta record, with a per-image ceiling that admits exactly
    // one such image: the real turn after it must still carry its bytes.
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } };
    const reducer = new ChainReducer({ maxChainImageBase64: png.length });
    reducer.feed(record({ type: 'user', uuid: 'm4', isMeta: true, message: { role: 'user', content: [image] } }));
    reducer.feed(record({ type: 'user', uuid: 'u1', message: { role: 'user', content: [image] } }));
    const items = reducer.items;
    expect(items).toHaveLength(1);
    expect(items[0]?.kind === 'user' && items[0].attachments?.[0]).toEqual({
      kind: 'image',
      mediaType: 'image/png',
      byteSize: 70,
      data: png,
    });
  });

  it('still emits an ordinary user turn when isMeta is absent or false', () => {
    const reducer = new ChainReducer();
    reducer.feed(
      record({ type: 'user', uuid: 'u1', isMeta: false, message: { role: 'user', content: 'typed this' } }),
    );
    expect(reducer.items).toHaveLength(1);
    expect(reducer.items[0]?.kind === 'user' && reducer.items[0].text).toBe('typed this');
  });
});

describe('ChainReducer suffix behavior (mid-file windows)', () => {
  function record(obj: object) {
    const parsed = parseLine(JSON.stringify(obj));
    if (parsed === null || !isRecordLine(parsed)) throw new Error('fixture line is not a record');
    return parsed;
  }

  it('silently drops an orphan tool_result whose tool_use is outside the window', () => {
    const reducer = new ChainReducer();
    const { appended, updated } = reducer.feed(
      record({
        type: 'user',
        uuid: 'r1',
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'missing-tool', content: 'ok' }],
        },
      }),
    );
    expect(appended).toEqual([]);
    expect(updated).toEqual([]);
    expect(reducer.items).toEqual([]);
  });

  it('leaves a tool_use pending when its result falls outside the window', () => {
    const reducer = new ChainReducer();
    reducer.feed(
      record({
        type: 'assistant',
        uuid: 'a1',
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }],
        },
      }),
    );
    const tool = reducer.items.find((i) => i.kind === 'tool');
    expect(tool).toBeDefined();
    expect(tool?.kind === 'tool' && tool.status).toBe('pending');
  });
});

describe('user attachments', () => {
  function record(obj: object) {
    const parsed = parseLine(JSON.stringify(obj));
    if (parsed === null || !isRecordLine(parsed)) throw new Error('fixture line is not a record');
    return parsed;
  }

  // A real 1x1 PNG. The corpus shape is exactly this: type 'image', a base64
  // source with media_type and data, sitting on a user record beside text.
  const PNG_BASE64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  function imageRecord(uuid: string, data = PNG_BASE64, text?: string) {
    const content: unknown[] = [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data } }];
    if (text !== undefined) content.unshift({ type: 'text', text });
    return record({ type: 'user', uuid, message: { role: 'user', content } });
  }

  it('carries an image block onto the user item', () => {
    const reducer = new ChainReducer();
    reducer.feed(imageRecord('u1', PNG_BASE64, 'look at this'));
    const [item] = reducer.items;
    expect(item?.kind).toBe('user');
    if (item?.kind !== 'user') return;
    expect(item.text).toBe('look at this');
    expect(item.attachments).toEqual([
      { kind: 'image', mediaType: 'image/png', byteSize: 70, data: PNG_BASE64 },
    ]);
  });

  it('emits a user item for an image sent with no prose', () => {
    const reducer = new ChainReducer();
    reducer.feed(imageRecord('u1'));
    expect(reducer.items).toHaveLength(1);
    const [item] = reducer.items;
    expect(item?.kind === 'user' && item.text).toBe('');
    expect(item?.kind === 'user' && item.attachments?.length).toBe(1);
  });

  it('leaves the attachments field off a turn with no attachments', () => {
    const reducer = new ChainReducer();
    reducer.feed(record({ type: 'user', uuid: 'u1', message: { role: 'user', content: 'plain' } }));
    const [item] = reducer.items;
    expect(item?.kind === 'user' && 'attachments' in item).toBe(false);
  });

  it('elides an image over the per-image ceiling but keeps its size', () => {
    const reducer = new ChainReducer({ maxInlineImageBase64: 32 });
    reducer.feed(imageRecord('u1'));
    const [item] = reducer.items;
    expect(item?.kind === 'user' && item.attachments).toEqual([
      { kind: 'image', mediaType: 'image/png', byteSize: 70, elided: 'too-large' },
    ]);
  });

  it('spends a whole-chain budget and elides what is past it', () => {
    // Room for one payload of this size, not two.
    const reducer = new ChainReducer({ maxChainImageBase64: PNG_BASE64.length + 1 });
    reducer.feed(imageRecord('u1'));
    reducer.feed(imageRecord('u2'));
    const [first, second] = reducer.items;
    expect(first?.kind === 'user' && first.attachments?.[0]?.data).toBe(PNG_BASE64);
    expect(second?.kind === 'user' && second.attachments?.[0]?.data).toBeUndefined();
    expect(second?.kind === 'user' && second.attachments?.[0]?.elided).toBe('over-budget');
  });

  it('gives each reducer its own budget, so a page is bounded on its own', () => {
    const options = { maxChainImageBase64: PNG_BASE64.length + 1 };
    const pageA = new ChainReducer(options);
    pageA.feed(imageRecord('u1'));
    const pageB = new ChainReducer(options);
    pageB.feed(imageRecord('u2'));
    expect(pageA.items[0]?.kind === 'user' && pageA.items[0].attachments?.[0]?.data).toBe(PNG_BASE64);
    expect(pageB.items[0]?.kind === 'user' && pageB.items[0].attachments?.[0]?.data).toBe(PNG_BASE64);
  });

  it('starts a fresh budget for each record fed after the snapshot is taken', () => {
    // The live feed holds one reducer for the whole subscription and drains
    // appended records through it. Each drained record's items go out as their
    // own message, so a screenshot attached an hour into a session must not be
    // elided by what the snapshot already spent.
    const reducer = new ChainReducer({ maxChainImageBase64: PNG_BASE64.length + 1 });
    reducer.feed(imageRecord('u1'));
    const snapshot = reducer.items;
    expect(snapshot[0]?.kind === 'user' && snapshot[0].attachments?.[0]?.data).toBe(PNG_BASE64);
    for (const uuid of ['u2', 'u3']) {
      const { appended } = reducer.feed(imageRecord(uuid));
      const item = appended[0];
      expect(item?.kind === 'user' && item.attachments?.[0]?.data).toBe(PNG_BASE64);
    }
  });

  it('keeps one budget across the whole snapshot, however many records it is', () => {
    const reducer = new ChainReducer({ maxChainImageBase64: PNG_BASE64.length + 1 });
    reducer.feed(imageRecord('u1'));
    reducer.feed(imageRecord('u2'));
    // Reading items ends the snapshot; the spend above happened inside it.
    const [, second] = reducer.items;
    expect(second?.kind === 'user' && second.attachments?.[0]?.elided).toBe('over-budget');
  });

  it('spends one budget per drained record, not one per drain batch member', () => {
    // Two images in a single record share that record's budget, since they
    // travel together in one appended item.
    const reducer = new ChainReducer({ maxChainImageBase64: PNG_BASE64.length + 1 });
    reducer.endSnapshot();
    const twoImages = record({
      type: 'user',
      uuid: 'u1',
      message: {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG_BASE64 } },
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG_BASE64 } },
        ],
      },
    });
    const { appended } = reducer.feed(twoImages);
    const item = appended[0];
    expect(item?.kind === 'user' && item.attachments?.[0]?.data).toBe(PNG_BASE64);
    expect(item?.kind === 'user' && item.attachments?.[1]?.elided).toBe('over-budget');
  });

  it('refuses to inline an image whose media type is not one the send path allows', () => {
    const reducer = new ChainReducer();
    reducer.feed(
      record({
        type: 'user',
        uuid: 'u1',
        message: {
          role: 'user',
          content: [
            {
              type: 'image',
              source: { type: 'base64', media_type: 'image/svg+xml', data: PNG_BASE64 },
            },
          ],
        },
      }),
    );
    const [item] = reducer.items;
    expect(item?.kind === 'user' && item.attachments).toEqual([
      { kind: 'image', mediaType: 'image/svg+xml', byteSize: 70, elided: 'no-inline-view' },
    ]);
  });

  it('names a document without carrying its bytes', () => {
    const reducer = new ChainReducer();
    reducer.feed(
      record({
        type: 'user',
        uuid: 'u1',
        message: {
          role: 'user',
          content: [
            { type: 'text', text: 'read this' },
            {
              type: 'document',
              source: { type: 'base64', media_type: 'application/pdf', data: PNG_BASE64 },
            },
          ],
        },
      }),
    );
    const [item] = reducer.items;
    expect(item?.kind === 'user' && item.attachments).toEqual([
      { kind: 'document', mediaType: 'application/pdf', byteSize: 70, elided: 'no-inline-view' },
    ]);
  });

  it('ignores a source shape it cannot render from', () => {
    const reducer = new ChainReducer();
    reducer.feed(
      record({
        type: 'user',
        uuid: 'u1',
        message: {
          role: 'user',
          content: [
            { type: 'text', text: 'hi' },
            { type: 'image', source: { type: 'url', url: 'https://example.com/x.png' } },
          ],
        },
      }),
    );
    const [item] = reducer.items;
    expect(item?.kind === 'user' && item.text).toBe('hi');
    expect(item?.kind === 'user' && 'attachments' in item).toBe(false);
  });

  it('does not turn a tool_result record into a user turn', () => {
    const reducer = new ChainReducer();
    reducer.feed(
      record({
        type: 'user',
        uuid: 'u1',
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'missing-tool',
              content: [
                { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG_BASE64 } },
              ],
            },
          ],
        },
      }),
    );
    expect(reducer.items).toEqual([]);
  });
});

describe('fallback id namespacing across pages', () => {
  function record(obj: object) {
    const parsed = parseLine(JSON.stringify(obj));
    if (parsed === null || !isRecordLine(parsed)) throw new Error('fixture line is not a record');
    return parsed;
  }

  function pageIds(idNamespace?: string): string[] {
    const reducer = new ChainReducer(idNamespace === undefined ? {} : { idNamespace });
    // Records without uuids: every id below comes from a fallback path.
    reducer.feed(record({ type: 'user', message: { role: 'user', content: 'hello' } }));
    reducer.feed(
      record({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'text', text: 'hi there' }] },
      }),
    );
    return reducer.items.map((i) => i.id);
  }

  it('keeps uuid-less ids unique across two separately reduced pages', () => {
    const pageA = pageIds('4096');
    const pageB = pageIds('8192');
    expect(pageA.length).toBeGreaterThan(1);
    expect(pageA).toEqual(pageIds('4096'));
    const combined = new Set([...pageA, ...pageB]);
    expect(combined.size).toBe(pageA.length + pageB.length);
  });

  it('keeps the historical fallback ids when no namespace is given', () => {
    expect(pageIds()).toEqual(['anon:0', 'a:0']);
  });
});

describe('ChainReducer.attachSubagent (sidecars seen after the fold)', () => {
  function record(obj: object) {
    const parsed = parseLine(JSON.stringify(obj));
    if (parsed === null || !isRecordLine(parsed)) throw new Error('fixture line is not a record');
    return parsed;
  }

  function agentCall(toolUseId: string) {
    return record({
      type: 'assistant',
      uuid: 'a1',
      timestamp: '2026-08-17T10:00:00.000Z',
      message: {
        role: 'assistant',
        content: [
          {
            type: 'tool_use',
            id: toolUseId,
            name: 'Agent',
            input: { description: 'look around', prompt: 'go' },
          },
        ],
      },
    });
  }

  function source(overrides: Partial<SubagentSource> = {}): SubagentSource {
    return {
      toolUseId: 't1',
      agentType: 'Explore',
      description: 'look around',
      items: [{ kind: 'assistant-text', id: 's:0', text: 'found it' }],
      ...overrides,
    };
  }

  it('refreshes a subagent item that is already rendered', () => {
    const subagents = new Map<string, SubagentSource>([['t1', source()]]);
    const reducer = new ChainReducer({ subagents });
    reducer.feed(agentCall('t1'));
    expect(reducer.items[0]?.kind).toBe('subagent');

    const grown = source({
      agentId: 'sidecar-9',
      model: 'opus',
      items: [
        { kind: 'assistant-text', id: 's:0', text: 'found it' },
        { kind: 'assistant-text', id: 's:1', text: 'and more' },
      ],
    });
    const replacements = reducer.attachSubagent('t1', grown);
    expect(replacements).toHaveLength(1);
    const item = replacements[0];
    expect(item?.kind).toBe('subagent');
    if (item?.kind !== 'subagent') return;
    expect(item.id).toBe('t1');
    expect(item.timestamp).toBe('2026-08-17T10:00:00.000Z');
    expect(item.items).toHaveLength(2);
    expect(item.agentId).toBe('sidecar-9');
    expect(item.model).toBe('opus');
    expect(item.summary).toEqual(summarizeChain(grown.items));
    expect(reducer.items[0]).toBe(item);
  });

  it('measures a lane from the start its loader recovered, not from its window', () => {
    // The source a tail-bounded sidecar read produces: items from the end of
    // the conversation, and separately the time the conversation began.
    const windowed = source({
      startedAt: '2026-08-13T00:00:00.000Z',
      items: [
        { kind: 'assistant-text', id: 's:0', text: 'late', timestamp: '2026-08-13T01:30:00.000Z' },
        { kind: 'assistant-text', id: 's:1', text: 'later', timestamp: '2026-08-13T02:00:00.000Z' },
      ],
    });
    const reducer = new ChainReducer({ subagents: new Map([['t1', windowed]]) });
    reducer.feed(agentCall('t1'));
    const item = reducer.items[0];
    expect(item?.kind).toBe('subagent');
    if (item?.kind !== 'subagent') return;
    expect(item.summary?.startedAt).toBe('2026-08-13T00:00:00.000Z');
    expect(item.summary?.elapsedMs).toBe(2 * 60 * 60_000);

    // And again on the refresh path, where a growing sidecar is re-read.
    const grown = source({
      startedAt: '2026-08-13T00:00:00.000Z',
      items: [
        ...windowed.items,
        { kind: 'assistant-text', id: 's:2', text: 'last', timestamp: '2026-08-13T02:30:00.000Z' },
      ],
    });
    const replaced = reducer.attachSubagent('t1', grown)[0];
    if (replaced?.kind !== 'subagent') return;
    expect(replaced.summary?.startedAt).toBe('2026-08-13T00:00:00.000Z');
    expect(replaced.summary?.elapsedMs).toBe(2.5 * 60 * 60_000);
  });

  it('upgrades a plain tool row into a subagent item in place', () => {
    const reducer = new ChainReducer();
    reducer.feed(
      record({
        type: 'assistant',
        uuid: 'a0',
        message: { role: 'assistant', content: [{ type: 'text', text: 'delegating' }] },
      }),
    );
    reducer.feed(agentCall('t1'));
    reducer.feed(
      record({
        type: 'user',
        uuid: 'u1',
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 't1', content: 'done' }],
        },
      }),
    );
    expect(reducer.items[1]?.kind).toBe('tool');

    const replacements = reducer.attachSubagent('t1', source({ agentId: 'sidecar-9' }));
    expect(replacements).toHaveLength(1);
    const item = replacements[0];
    expect(item?.kind).toBe('subagent');
    if (item?.kind !== 'subagent') return;
    expect(item.id).toBe('t1');
    expect(item.timestamp).toBe('2026-08-17T10:00:00.000Z');
    // The tool's resolved status carries over rather than reverting to pending.
    expect(item.status).toBe('ok');
    expect(item.agentType).toBe('Explore');
    expect(item.items).toHaveLength(1);
    // Spliced at the same index, behind the untouched text item; the tool row
    // it replaced is gone.
    expect(reducer.items).toHaveLength(2);
    expect(reducer.items[0]?.kind).toBe('assistant-text');
    expect(reducer.items[1]).toBe(item);
  });

  it('refreshes an item it previously upgraded, as the sidecar keeps growing', () => {
    const reducer = new ChainReducer();
    reducer.feed(agentCall('t1'));
    expect(reducer.attachSubagent('t1', source())).toHaveLength(1);

    const grown = source({
      agentId: 'sidecar-9',
      items: [
        { kind: 'assistant-text', id: 's:0', text: 'found it' },
        { kind: 'assistant-text', id: 's:1', text: 'and more' },
      ],
    });
    const replacements = reducer.attachSubagent('t1', grown);
    expect(replacements).toHaveLength(1);
    const item = replacements[0];
    expect(item?.kind).toBe('subagent');
    if (item?.kind !== 'subagent') return;
    expect(item.items).toHaveLength(2);
    expect(item.agentId).toBe('sidecar-9');
    expect(reducer.items).toHaveLength(1);
    expect(reducer.items[0]).toBe(item);
  });

  it('returns nothing when the sidecar beats its tool_use record to disk', () => {
    const reducer = new ChainReducer();
    expect(reducer.attachSubagent('t1', source())).toEqual([]);
    expect(reducer.items).toEqual([]);
  });

  it('folds a record fed after an early attach straight into a subagent item', () => {
    const reducer = new ChainReducer();
    reducer.attachSubagent('t1', source({ agentId: 'sidecar-9', model: 'opus' }));
    const { appended } = reducer.feed(agentCall('t1'));
    expect(appended).toHaveLength(1);
    const item = appended[0];
    expect(item?.kind).toBe('subagent');
    if (item?.kind !== 'subagent') return;
    expect(item.id).toBe('t1');
    expect(item.agentType).toBe('Explore');
    expect(item.agentId).toBe('sidecar-9');
    expect(item.items).toHaveLength(1);
  });
});
