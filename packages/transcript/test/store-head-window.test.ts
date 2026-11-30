// Exactness has to come from the read, not from a separate stat. sessionMeta
// stats the transcript and then reads its head; a transcript sitting just
// under the 256 KB window can cross it in between, and the old code took the
// stale size as proof that the head read had covered the whole file — so a
// prefix's turn count and diff stat went out as exact, and the daemon prefers
// exact numbers over its own index.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it, vi } from 'vitest';

const GREW_MARKER = 'grew-under-the-stat.jsonl';
/** What the stat reports for that file: just under the head window. */
const STALE_SIZE = 250 * 1024;

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    stat: async (path: Parameters<typeof actual.stat>[0]) => {
      const real = await actual.stat(path);
      if (typeof path === 'string' && path.endsWith(GREW_MARKER)) {
        return Object.assign(Object.create(Object.getPrototypeOf(real)), real, {
          size: STALE_SIZE,
        });
      }
      return real;
    },
  };
});

const { ClaudeStore } = await import('../src/store.js');

const scratchDir = mkdtempSync(join(tmpdir(), 'sessionplane-head-window-'));
const store = new ClaudeStore({ claudeDir: scratchDir });

afterAll(() => rmSync(scratchDir, { recursive: true, force: true }));

describe('a transcript that grows past the head window between the stat and the read', () => {
  it('reports no counts rather than counts taken from the prefix', async () => {
    const path = join(scratchDir, GREW_MARKER);
    const prompt = (n: number) =>
      JSON.stringify({
        type: 'user',
        uuid: `u${n}`,
        parentUuid: null,
        cwd: '/p',
        timestamp: '2026-08-01T00:00:00.000Z',
        message: { role: 'user', content: `prompt ${n} ${'x'.repeat(1024)}` },
      });
    // 400 records of a little over 1 KB each: well past the 256 KB window,
    // while the mocked stat still calls it 250 KB.
    writeFileSync(
      path,
      Array.from({ length: 400 }, (_unused, n) => prompt(n)).join('\n') + '\n',
    );

    const meta = await store.sessionMeta(path);
    expect(meta).toBeDefined();
    expect(meta?.turnCount).toBeUndefined();
    expect(meta?.assistantTurnCount).toBeUndefined();
    expect(meta?.diffStat).toBeUndefined();
  });

  it('still reports exact counts for a transcript the read reached the end of', async () => {
    const path = join(scratchDir, 'small.jsonl');
    writeFileSync(
      path,
      JSON.stringify({
        type: 'user',
        uuid: 'u1',
        parentUuid: null,
        cwd: '/p',
        timestamp: '2026-08-01T00:00:00.000Z',
        message: { role: 'user', content: 'hello' },
      }) + '\n',
    );
    const meta = await store.sessionMeta(path);
    expect(meta?.turnCount).toBe(1);
    expect(meta?.assistantTurnCount).toBe(0);
    expect(meta?.diffStat).toEqual({ added: 0, removed: 0, files: 0 });
  });
});
