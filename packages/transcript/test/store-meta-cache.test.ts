// ClaudeStore keeps each transcript's scan result until the file's size or
// mtime changes. A hit is proven by changing the file's bytes without changing
// its size or mtime: the stale cached result comes back only if the file was
// not re-read.

import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ClaudeStore } from '../src/store.js';

const SESSION_ID = '22222222-2222-2222-2222-222222222222';
const PROJECT_DIR = '-Users-test-cache';
// Whole seconds, so the mtime survives the float round trip through utimes.
const BASE_MTIME_SECONDS = 1_780_000_000;
const MTIME_BUMP_SECONDS = 60;

const roots: string[] = [];

function transcript(prompt: string): string {
  return (
    JSON.stringify({
      type: 'user',
      uuid: 'u1',
      parentUuid: null,
      cwd: '/Users/test/cache',
      timestamp: '2026-08-01T00:00:00.000Z',
      message: { role: 'user', content: prompt },
    }) + '\n'
  );
}

function makeStore(prompt: string): { store: ClaudeStore; file: string; projectDir: string } {
  const root = mkdtempSync(join(tmpdir(), 'sessionplane-store-cache-'));
  roots.push(root);
  const claudeDir = join(root, '.claude');
  const projectDir = join(claudeDir, 'projects', PROJECT_DIR);
  mkdirSync(projectDir, { recursive: true });
  const file = join(projectDir, `${SESSION_ID}.jsonl`);
  writeFileSync(file, transcript(prompt));
  utimesSync(file, BASE_MTIME_SECONDS, BASE_MTIME_SECONDS);
  const store = new ClaudeStore({ claudeDir, claudeStateFile: join(root, '.claude.json') });
  return { store, file, projectDir };
}

async function titleOf(store: ClaudeStore): Promise<string | undefined> {
  return (await store.scanAllSessions()).sessions[0]?.title;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('ClaudeStore transcript metadata cache', () => {
  it('does not reopen a transcript whose size and mtime are unchanged', async () => {
    const { store, file } = makeStore('aaaa');
    expect(await titleOf(store)).toBe('aaaa');
    writeFileSync(file, transcript('bbbb')); // same length, different bytes
    utimesSync(file, BASE_MTIME_SECONDS, BASE_MTIME_SECONDS);
    expect(await titleOf(store)).toBe('aaaa');
  });

  it('re-reads when the size changes', async () => {
    const { store, file } = makeStore('aaaa');
    expect(await titleOf(store)).toBe('aaaa');
    writeFileSync(file, transcript('cccccc'));
    utimesSync(file, BASE_MTIME_SECONDS, BASE_MTIME_SECONDS);
    expect(await titleOf(store)).toBe('cccccc');
  });

  it('re-reads when the mtime changes', async () => {
    const { store, file } = makeStore('aaaa');
    expect(await titleOf(store)).toBe('aaaa');
    writeFileSync(file, transcript('bbbb'));
    const bumped = BASE_MTIME_SECONDS + MTIME_BUMP_SECONDS;
    utimesSync(file, bumped, bumped);
    expect(await titleOf(store)).toBe('bbbb');
  });

  it('evicts a deleted transcript so a recreated file is read fresh', async () => {
    const { store, file } = makeStore('aaaa');
    expect(await titleOf(store)).toBe('aaaa');
    rmSync(file);
    expect((await store.scanAllSessions()).sessions).toEqual([]);
    writeFileSync(file, transcript('bbbb'));
    utimesSync(file, BASE_MTIME_SECONDS, BASE_MTIME_SECONDS);
    expect(await titleOf(store)).toBe('bbbb');
  });

  it('evicts transcripts under a removed project dir', async () => {
    const { store, file, projectDir } = makeStore('aaaa');
    expect(await titleOf(store)).toBe('aaaa');
    rmSync(projectDir, { recursive: true });
    expect((await store.scanAllSessions()).sessions).toEqual([]);
    mkdirSync(projectDir);
    writeFileSync(file, transcript('bbbb'));
    utimesSync(file, BASE_MTIME_SECONDS, BASE_MTIME_SECONDS);
    expect(await titleOf(store)).toBe('bbbb');
  });

  it('does not let a caller mutate the cached result', async () => {
    const { store } = makeStore('aaaa');
    const first = (await store.scanAllSessions()).sessions[0]!;
    first.title = 'mutated';
    expect(await titleOf(store)).toBe('aaaa');
  });
});
