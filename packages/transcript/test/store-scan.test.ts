// scanAllSessions reports whether the reads behind a listing succeeded. A scan
// that could not read a directory lists fewer sessions than exist, and callers
// that read absence as deletion have to be able to tell that apart from a
// store that genuinely holds nothing.

import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ClaudeStore } from '../src/store.js';

const SESSION_ID = '11111111-1111-1111-1111-111111111111';
const PROJECT_DIR = '-Users-test-scan';
const READABLE_MODE = 0o755;
const UNREADABLE_MODE = 0o000;

const roots: string[] = [];

function makeStore(): { store: ClaudeStore; projectsDir: string; projectDir: string } {
  const root = mkdtempSync(join(tmpdir(), 'sessionplane-store-scan-'));
  roots.push(root);
  const claudeDir = join(root, '.claude');
  const projectsDir = join(claudeDir, 'projects');
  const projectDir = join(projectsDir, PROJECT_DIR);
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(
    join(projectDir, `${SESSION_ID}.jsonl`),
    JSON.stringify({
      type: 'user',
      uuid: 'u1',
      parentUuid: null,
      cwd: '/Users/test/scan',
      timestamp: '2026-08-01T00:00:00.000Z',
      message: { role: 'user', content: 'hello' },
    }) + '\n',
  );
  const store = new ClaudeStore({ claudeDir, claudeStateFile: join(root, '.claude.json') });
  return { store, projectsDir, projectDir };
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    // Restore access first, or the recursive remove hits the same EACCES.
    chmodSync(join(root, '.claude', 'projects'), READABLE_MODE);
    chmodSync(join(root, '.claude', 'projects', PROJECT_DIR), READABLE_MODE);
    rmSync(root, { recursive: true, force: true });
  }
});

describe('ClaudeStore.scanAllSessions', () => {
  it('reports a complete scan of a readable store', async () => {
    const { store } = makeStore();
    const scan = await store.scanAllSessions();
    expect(scan.complete).toBe(true);
    expect(scan.sessions.map((s) => s.sessionId)).toEqual([SESSION_ID]);
  });

  it('reports a complete scan when the store has no projects dir at all', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sessionplane-store-empty-'));
    const store = new ClaudeStore({
      claudeDir: join(root, '.claude'),
      claudeStateFile: join(root, '.claude.json'),
    });
    const scan = await store.scanAllSessions();
    // Absent is not the same failure as unreadable: a user with no sessions
    // yet has genuinely nothing, and that answer is trustworthy.
    expect(scan).toEqual({ sessions: [], complete: true });
    rmSync(root, { recursive: true, force: true });
  });

  it('reports an incomplete scan when the projects dir cannot be read', async () => {
    const { store, projectsDir } = makeStore();
    chmodSync(projectsDir, UNREADABLE_MODE);
    const scan = await store.scanAllSessions();
    expect(scan.complete).toBe(false);
    expect(scan.sessions).toEqual([]);
  });

  it('reports an incomplete scan when one project dir cannot be read', async () => {
    const { store, projectDir } = makeStore();
    chmodSync(projectDir, UNREADABLE_MODE);
    const scan = await store.scanAllSessions();
    expect(scan.complete).toBe(false);
    expect(scan.sessions).toEqual([]);
  });
});
