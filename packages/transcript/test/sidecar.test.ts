import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  agentIdFromToolResult,
  listSidecars,
  loadSidecarChain,
  loadSidecarItems,
  loadSubagents,
  subagentsDirFor,
  SIDECAR_TRUNCATION_ID_PREFIX,
  SIDECAR_TRUNCATION_SUBTYPE,
  type SidecarRef,
} from '../src/session.js';
import { summarizeChain } from '../src/summary.js';

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

const SESSION = 'ffffffff-1111-2222-3333-444444444444';
const WITH_META = 'a1111111111111111';
const NO_META = 'a2222222222222222';
const META_NO_TOOL_USE_ID = 'a3333333333333333';
const HOUSEKEEPING = 'prompt_suggestion-a74ac3';

let root: string;
let transcriptPath: string;

function jsonl(records: Record<string, unknown>[]): string {
  return records.map((r) => JSON.stringify(r)).join('\n') + '\n';
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'sessionplane-sidecar-'));
  transcriptPath = join(root, `${SESSION}.jsonl`);
  writeFileSync(
    transcriptPath,
    jsonl([
      {
        type: 'user',
        uuid: 'u1',
        parentUuid: null,
        sessionId: SESSION,
        cwd: root,
        message: { role: 'user', content: 'delegate it' },
      },
    ]),
  );

  const dir = subagentsDirFor(transcriptPath);
  mkdirSync(dir, { recursive: true });

  const conversation = jsonl([
    {
      type: 'user',
      uuid: 's1',
      parentUuid: null,
      isSidechain: true,
      sessionId: SESSION,
      timestamp: '2026-08-13T00:00:00.000Z',
      message: { role: 'user', content: 'go look' },
    },
    {
      type: 'assistant',
      uuid: 's2',
      parentUuid: 's1',
      sessionId: SESSION,
      timestamp: '2026-08-13T00:00:03.000Z',
      message: {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'toolu_inner', name: 'Grep', input: { pattern: 'x' } }],
      },
    },
  ]);

  for (const agentId of [WITH_META, NO_META, META_NO_TOOL_USE_ID, HOUSEKEEPING]) {
    writeFileSync(join(dir, `agent-${agentId}.jsonl`), conversation);
  }
  writeFileSync(
    join(dir, `agent-${WITH_META}.meta.json`),
    JSON.stringify({
      agentType: 'Explore',
      description: 'map the store',
      toolUseId: 'toolu_outer',
      spawnDepth: 1,
      model: 'sonnet',
    }),
  );
  writeFileSync(
    join(dir, `agent-${META_NO_TOOL_USE_ID}.meta.json`),
    JSON.stringify({ agentType: 'general-purpose', description: 'no tool use id here' }),
  );
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('listSidecars', () => {
  it('finds sidecars with and without a metadata file', async () => {
    const refs = await listSidecars(transcriptPath);
    const ids = refs.map((r) => r.agentId).sort();
    expect(ids).toEqual([WITH_META, NO_META, META_NO_TOOL_USE_ID].sort());
  });

  it('drops the CLI housekeeping sidecars nobody delegated', async () => {
    const refs = await listSidecars(transcriptPath);
    expect(refs.some((r) => r.agentId.includes('prompt_suggestion'))).toBe(false);
  });

  it('carries the metadata through when there is one', async () => {
    const refs = await listSidecars(transcriptPath);
    const ref = refs.find((r) => r.agentId === WITH_META);
    expect(ref?.toolUseId).toBe('toolu_outer');
    expect(ref?.agentType).toBe('Explore');
    expect(ref?.description).toBe('map the store');
    expect(ref?.model).toBe('sonnet');
    expect(ref?.spawnDepth).toBe(1);
  });

  it('still reports a sidecar whose metadata file is missing', async () => {
    const refs = await listSidecars(transcriptPath);
    const ref = refs.find((r) => r.agentId === NO_META);
    expect(ref).toBeDefined();
    expect(ref?.metaPath).toBeUndefined();
    expect(ref?.toolUseId).toBeUndefined();
    // The conversation is readable whether or not the metadata survived.
    expect((await loadSidecarItems(ref!)).length).toBeGreaterThan(0);
  });

  it('returns nothing for a session with no subagents directory', async () => {
    expect(await listSidecars(join(fixturesDir, 'compaction-and-patch.jsonl'))).toEqual([]);
  });
});

// A sidecar is as big as the work it recorded — 8.0 MB is the largest in
// ~/.claude/projects — and every byte read here is reduced, sent over the RPC
// socket and rendered whole by a client.
describe('loadSidecarItems bounds', () => {
  const BIG = 'a4444444444444444';
  let bigRef: SidecarRef;

  beforeAll(() => {
    const dir = subagentsDirFor(transcriptPath);
    const records: Record<string, unknown>[] = [
      {
        type: 'user',
        uuid: 'big-0',
        parentUuid: null,
        isSidechain: true,
        sessionId: SESSION,
        timestamp: '2026-08-13T00:00:00.000Z',
        message: { role: 'user', content: 'go look' },
      },
    ];
    for (let i = 1; i <= 400; i += 1) {
      records.push({
        type: 'assistant',
        uuid: `big-${i}`,
        parentUuid: `big-${i - 1}`,
        sessionId: SESSION,
        timestamp: '2026-08-13T00:00:00.000Z',
        message: { role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(200) }] },
      });
    }
    writeFileSync(join(dir, `agent-${BIG}.jsonl`), jsonl(records));
    bigRef = { agentId: BIG, jsonlPath: join(dir, `agent-${BIG}.jsonl`) };
  });

  it('reads a sidecar under the cap whole, with nothing prepended', async () => {
    const items = await loadSidecarItems(bigRef, { maxBytes: 8 * 1024 * 1024 });
    expect(items).toHaveLength(401);
    expect(items[0]?.kind).toBe('user');
  });

  it('keeps the end of an oversized sidecar and says so in the items', async () => {
    const items = await loadSidecarItems(bigRef, { maxBytes: 16 * 1024 });
    const notice = items[0];
    expect(notice?.kind).toBe('system');
    expect(notice).toMatchObject({ subtype: SIDECAR_TRUNCATION_SUBTYPE });
    expect(notice?.id).toBe(`${SIDECAR_TRUNCATION_ID_PREFIX}:${BIG}`);
    // Bounded by the cap, and it is the end of the conversation that survives.
    expect(items.length).toBeLessThan(120);
    expect(items.length).toBeGreaterThan(1);
    expect(items.some((item) => item.kind === 'user')).toBe(false);
  });

  it('bounds the sidecars stitched into a session as well', async () => {
    const map = await loadSubagents(transcriptPath, { maxBytes: 16 * 1024 });
    expect(map.size).toBeGreaterThan(0);
    for (const source of map.values()) expect(source.items.length).toBeGreaterThan(0);
  });
});

/**
 * A tail-bounded read keeps the end of a sidecar and drops its beginning, so
 * the earliest record left in hand is not the earliest record there was. The
 * shape measured on a real 5.7MB sidecar: a two-hour run whose surviving 4MB
 * window began an hour and a half in, rendering as 1h24m. Reproduced here at
 * the same shape and a size a test can write.
 */
describe('loadSidecarChain start recovery', () => {
  const LONG = 'a5555555555555555';
  const BEGAN_AT = '2026-08-13T00:00:00.000Z';
  const ENDED_AT = '2026-08-13T02:00:00.000Z';
  const RECORDS = 400;
  const WINDOW_BYTES = 16 * 1024;
  let longRef: SidecarRef;
  let longPath: string;
  const truncatedRoots: string[] = [];

  afterAll(() => {
    for (const dir of truncatedRoots.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  beforeAll(() => {
    const dir = subagentsDirFor(transcriptPath);
    const began = Date.parse(BEGAN_AT);
    const step = (Date.parse(ENDED_AT) - began) / (RECORDS - 1);
    const records: Record<string, unknown>[] = [
      {
        type: 'user',
        uuid: 'long-0',
        parentUuid: null,
        isSidechain: true,
        sessionId: SESSION,
        timestamp: BEGAN_AT,
        message: { role: 'user', content: 'go look' },
      },
    ];
    for (let i = 1; i < RECORDS; i += 1) {
      records.push({
        type: 'assistant',
        uuid: `long-${i}`,
        parentUuid: `long-${i - 1}`,
        isSidechain: true,
        sessionId: SESSION,
        timestamp: new Date(began + step * i).toISOString(),
        message: { role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(200) }] },
      });
    }
    longPath = join(dir, `agent-${LONG}.jsonl`);
    writeFileSync(longPath, jsonl(records));
    longRef = { agentId: LONG, jsonlPath: longPath };
  });

  it('reports the first record of a sidecar read whole', async () => {
    const chain = await loadSidecarChain(longRef, { maxBytes: 8 * 1024 * 1024 });
    expect(chain.items).toHaveLength(RECORDS);
    expect(chain.startedAt).toBe(BEGAN_AT);
  });

  it('recovers the true start from the head when only the tail was read', async () => {
    const chain = await loadSidecarChain(longRef, { maxBytes: WINDOW_BYTES });
    expect(chain.items[0]).toMatchObject({ subtype: SIDECAR_TRUNCATION_SUBTYPE });
    // The window really did drop the beginning: without the head read the
    // start would be whatever survived, which is well after the real one.
    const survivingFirst = chain.items.find((item) => item.timestamp !== undefined)?.timestamp;
    expect(survivingFirst).toBeDefined();
    expect(Date.parse(survivingFirst as string)).toBeGreaterThan(Date.parse(BEGAN_AT));
    expect(chain.startedAt).toBe(BEGAN_AT);
  });

  it('measures a truncated sidecar over its whole life, not its surviving window', async () => {
    const chain = await loadSidecarChain(longRef, { maxBytes: WINDOW_BYTES });
    const whole = Date.parse(ENDED_AT) - Date.parse(BEGAN_AT);
    const windowOnly = summarizeChain(chain.items);
    expect(windowOnly.elapsedMs).toBeLessThan(whole / 2);

    const recovered = summarizeChain(chain.items, { startedAt: chain.startedAt });
    expect(recovered.elapsedMs).toBe(whole);
    expect(recovered.startedAt).toBe(BEGAN_AT);
  });

  it('hands the recovered start to the source loadSubagents keys', async () => {
    // Its own session, so the sidecar being truncated is the one keyed. The
    // shared fixture above cannot show this: its keyed sidecar is small enough
    // to be read whole, so a start read from the head and a start read from
    // the items would agree there whether or not the head read exists.
    const ownRoot = mkdtempSync(join(tmpdir(), 'sessionplane-sidecar-truncated-'));
    truncatedRoots.push(ownRoot);
    const ownTranscript = join(ownRoot, `${SESSION}.jsonl`);
    writeFileSync(ownTranscript, jsonl([{ type: 'user', uuid: 'u1', parentUuid: null }]));
    const ownDir = subagentsDirFor(ownTranscript);
    mkdirSync(ownDir, { recursive: true });
    copyFileSync(longPath, join(ownDir, `agent-${LONG}.jsonl`));
    writeFileSync(
      join(ownDir, `agent-${LONG}.meta.json`),
      JSON.stringify({ toolUseId: 'toolu_long', agentType: 'Explore', description: 'the long one' }),
    );

    const map = await loadSubagents(ownTranscript, { maxBytes: WINDOW_BYTES });
    const source = map.get('toolu_long');
    expect(source).toBeDefined();
    expect(source?.startedAt).toBe(BEGAN_AT);
    // Genuinely truncated: the items themselves no longer reach back that far.
    const inHand = source?.items.find((item) => item.timestamp !== undefined)?.timestamp;
    expect(Date.parse(inHand as string)).toBeGreaterThan(Date.parse(BEGAN_AT));
  });
});

describe('loadSubagents', () => {
  it('keys only the sidecars whose metadata names a spawning tool call', async () => {
    const map = await loadSubagents(transcriptPath);
    expect([...map.keys()]).toEqual(['toolu_outer']);
  });

  it('carries the sidecar agentId through to the stitched source', async () => {
    const map = await loadSubagents(transcriptPath);
    expect(map.get('toolu_outer')?.agentId).toBe(WITH_META);
  });

  it('still populates agentId on the real fixture', async () => {
    const map = await loadSubagents(join(fixturesDir, 'forked.jsonl'));
    expect(map.size).toBeGreaterThan(0);
    for (const source of map.values()) {
      expect(source.agentId).toMatch(/^[0-9a-f]+$/);
    }
  });
});

describe('agentIdFromToolResult', () => {
  it('reads the agentId the Agent tool reports back', () => {
    const text =
      'Async agent launched successfully. (This tool result is internal metadata — never quote' +
      ' or paste any part of it, including the agentId below, into a user-facing reply.)\n' +
      'agentId: a955bb59d0c0de81e (internal ID - do not mention)';
    expect(agentIdFromToolResult(text)).toBe('a955bb59d0c0de81e');
  });

  it('reports nothing for a result that names no agent', () => {
    expect(agentIdFromToolResult('the file contains hello world')).toBeUndefined();
    expect(agentIdFromToolResult('')).toBeUndefined();
  });
});
