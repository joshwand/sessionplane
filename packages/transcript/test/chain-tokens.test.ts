// B46: the token figure a delegated lane reports, end to end from the records
// on disk. The fixture sidecars are real scrubbed transcripts, so what is
// asserted here is what those runs actually came to — the point of counting
// from records rather than inventing a number.
//
// The arithmetic has to be the substrate's own, or the same row would show one
// figure while the runner drives the subagent and a wildly different one the
// moment it settles and this summary takes over. `substrateTotal` below is
// that formula, reproduced straight off the raw file, and the counted result
// is checked against it.

import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { listSidecars, loadSidecarChain } from '../src/session.js';
import { summarizeChain } from '../src/summary.js';

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const transcript = join(fixturesDir, 'subagents.jsonl');

interface RawRow {
  responseId: string;
  context: number;
  output: number;
}

/** Every usage reading in a sidecar file, in file order, before any counting. */
function rawRows(path: string): RawRow[] {
  const out: RawRow[] = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (line.trim().length === 0) continue;
    let record: {
      isApiErrorMessage?: boolean;
      message?: { id?: string; model?: string; usage?: Record<string, number> };
    };
    try {
      record = JSON.parse(line) as typeof record;
    } catch {
      continue;
    }
    const message = record.message;
    const usage = message?.usage;
    if (usage === undefined || typeof message?.id !== 'string') continue;
    if (record.isApiErrorMessage === true || message.model === '<synthetic>') continue;
    out.push({
      responseId: message.id,
      context:
        (usage['input_tokens'] ?? 0) +
        (usage['cache_read_input_tokens'] ?? 0) +
        (usage['cache_creation_input_tokens'] ?? 0),
      output: usage['output_tokens'] ?? 0,
    });
  }
  return out;
}

/**
 * The substrate's own `total_tokens` for a task: the newest response's input
 * side, which it overwrites each time, plus a cumulative output.
 */
function substrateTotal(rows: readonly RawRow[]): number {
  const byResponse = new Map<string, { context: number; output: number }>();
  for (const row of rows) {
    const seen = byResponse.get(row.responseId);
    if (seen === undefined) {
      byResponse.set(row.responseId, { context: row.context, output: row.output });
      continue;
    }
    if (row.context > seen.context) seen.context = row.context;
    if (row.output > seen.output) seen.output = row.output;
  }
  let latestContext = 0;
  let output = 0;
  for (const entry of byResponse.values()) {
    latestContext = entry.context;
    output += entry.output;
  }
  return latestContext + output;
}

async function countedFor(agentId: string): Promise<{ counted: number; rows: RawRow[] }> {
  const ref = (await listSidecars(transcript)).find(
    (candidate) => candidate.agentId === agentId,
  );
  expect(ref, `no sidecar ${agentId}`).toBeDefined();
  const { items, startedAt } = await loadSidecarChain(ref!, {});
  const counted = summarizeChain(items, { startedAt }).tokens;
  expect(counted).toBeDefined();
  return { counted: counted as number, rows: rawRows(ref!.jsonlPath) };
}

describe('a sidecar reports what it came to', () => {
  it('counts the real figures out of the fixture sidecars', async () => {
    // Exact, because the fixture is fixed.
    // This sidecar has a parallel batch whose results arrived out of tool
    // order; with the whole batch on the chain the figure equals the
    // substrate's own total exactly.
    expect((await countedFor('a5dba453dc0733eb1')).counted).toBe(96_421);
    // One short of the substrate's own 82,702.
    expect((await countedFor('abf0f916d9281a89b')).counted).toBe(82_701);
  });

  it('lands within a couple of percent of the substrate own figure', async () => {
    // The gap is the active-chain filter: a response on an abandoned branch is
    // not part of the conversation being summarized, so it is not counted.
    // What matters is that the two are the same KIND of number.
    for (const agentId of ['a5dba453dc0733eb1', 'abf0f916d9281a89b']) {
      const { counted, rows } = await countedFor(agentId);
      const reference = substrateTotal(rows);
      expect(Math.abs(counted - reference) / reference).toBeLessThan(0.03);
    }
  });

  it('is nothing like a sum over responses', async () => {
    // The failure this guards. Each response reads the whole conversation
    // again, so adding whole responses up counts the same context once per
    // turn — on this sidecar an order of magnitude above the truth, and
    // growing with the length of the run.
    const { counted, rows } = await countedFor('a5dba453dc0733eb1');
    const byResponse = new Map<string, number>();
    for (const row of rows) {
      byResponse.set(row.responseId, Math.max(byResponse.get(row.responseId) ?? 0, row.context + row.output));
    }
    const summed = [...byResponse.values()].reduce((total, value) => total + value, 0);
    expect(summed).toBeGreaterThan(counted * 10);
  });

  it('is not the naive sum of the records either', async () => {
    // Every record of a response repeats that response's usage, so adding the
    // records up bills the run more than once over.
    const { rows } = await countedFor('a5dba453dc0733eb1');
    const distinct = new Set(rows.map((row) => row.responseId));
    expect(distinct.size).toBeLessThan(rows.length / 2);
  });

  it('carries the response id and both halves on the items themselves', async () => {
    const ref = (await listSidecars(transcript)).find(
      (candidate) => candidate.agentId === 'abf0f916d9281a89b',
    );
    const { items } = await loadSidecarChain(ref!, {});
    const carriers = items.filter((item) => 'usage' in item && item.usage !== undefined);
    expect(carriers.length).toBeGreaterThan(1);
    // Several items share one response, which is why the id travels with the
    // numbers.
    const responses = new Set(
      carriers.map((item) => ('usage' in item ? (item.usage?.responseId ?? '') : '')),
    );
    expect(responses.size).toBeLessThan(carriers.length);
    for (const item of carriers) {
      const usage = 'usage' in item ? item.usage : undefined;
      expect(usage?.contextTokens).toBeGreaterThan(0);
      expect(usage?.responseId.length ?? 0).toBeGreaterThan(0);
    }
  });

  it('reports nothing for a chain whose records carried no usage', () => {
    // The fold of a locally grouped run, or a transcript too old to carry it.
    expect(
      summarizeChain([{ kind: 'tool', id: 't1', name: 'Bash', input: {}, status: 'ok' }]).tokens,
    ).toBeUndefined();
  });
});
