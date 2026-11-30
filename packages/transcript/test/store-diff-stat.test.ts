// The store's own edit footprint. A transcript the head scan reads in full
// yields an exact SessionDiffStat, zeros included: the scan saw every record,
// so "this session edited nothing" is proven rather than unknown. Past the
// head window it is absent, on the same exact-or-absent rule as turnCount.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { ClaudeStore } from '../src/store.js';
import { diffStatOfToolResult } from '../src/diff-stat.js';

const scratchDir = mkdtempSync(join(tmpdir(), 'sessionplane-store-diffstat-'));
const store = new ClaudeStore({ claudeDir: scratchDir });

afterAll(() => rmSync(scratchDir, { recursive: true, force: true }));

let nextUuid = 0;

function editRecord(filePath: string, added: number, removed: number): object {
  const lines = [
    ...Array.from({ length: removed }, (_unused, i) => `-old ${i}`),
    ...Array.from({ length: added }, (_unused, i) => `+new ${i}`),
    ' context',
  ];
  return {
    type: 'user',
    uuid: `u${nextUuid++}`,
    parentUuid: null,
    cwd: '/p',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
    toolUseResult: {
      filePath,
      structuredPatch: [{ oldStart: 1, oldLines: removed, newStart: 1, newLines: added, lines }],
    },
  };
}

function promptRecord(text: string): object {
  return {
    type: 'user',
    uuid: `u${nextUuid++}`,
    parentUuid: null,
    cwd: '/p',
    message: { role: 'user', content: text },
  };
}

function writeTranscript(name: string, lines: object[]): string {
  const path = join(scratchDir, name);
  writeFileSync(path, lines.map((line) => JSON.stringify(line)).join('\n') + '\n');
  return path;
}

describe('sessionMeta diff stat', () => {
  it('sums the patches and counts each file once', async () => {
    const path = writeTranscript('edits.jsonl', [
      promptRecord('do it'),
      editRecord('/p/a.ts', 3, 1),
      editRecord('/p/a.ts', 2, 0),
      editRecord('/p/b.ts', 5, 4),
    ]);
    const meta = await store.sessionMeta(path);
    expect(meta?.diffStat).toEqual({ added: 10, removed: 5, files: 2 });
  });

  it('reports a proven zero for a session that edited nothing', async () => {
    // The point of the whole exercise: a fully scanned transcript that made no
    // edits says so, so a client can tell "made no edits" from "not measured".
    const path = writeTranscript('no-edits.jsonl', [promptRecord('just a question')]);
    const meta = await store.sessionMeta(path);
    expect(meta?.diffStat).toEqual({ added: 0, removed: 0, files: 0 });
  });

  it('stays absent once the transcript outgrows the head scan', async () => {
    const filler = 'x'.repeat(4096);
    const lines: object[] = [];
    for (let i = 0; i < 80; i++) lines.push(promptRecord(`${filler} ${i}`));
    lines.push(editRecord('/p/a.ts', 1, 0));
    const path = writeTranscript('big.jsonl', lines);
    const meta = await store.sessionMeta(path);
    expect(meta?.sizeBytes).toBeGreaterThan(256 * 1024);
    expect(meta?.diffStat).toBeUndefined();
  });
});

describe('diffStatOfToolResult, results without a patch array', () => {
  it('scores a create that omits the structuredPatch key from its content', async () => {
    expect(diffStatOfToolResult({ type: 'create', filePath: '/p/n.ts', content: 'a\nb\nc\n' })).toEqual(
      { added: 3, removed: 0, files: 1 },
    );
  });

  it('scores a create whose patch is present but empty, as CC writes it today', () => {
    expect(
      diffStatOfToolResult({
        type: 'create',
        filePath: '/p/n.ts',
        content: 'a\nb\n',
        structuredPatch: [],
      }),
    ).toEqual({ added: 2, removed: 0, files: 1 });
  });

  it('leaves an ExitPlanMode result out of the totals', () => {
    // {plan, isAgent, filePath} is the only shape in ~/.claude/projects that
    // carries a filePath without a structuredPatch, and it edits nothing. The
    // type discriminator is what keeps it out.
    expect(
      diffStatOfToolResult({ plan: '# Plan\n\nsteps', isAgent: false, filePath: '/p/plan.md' }),
    ).toBeUndefined();
  });
});
