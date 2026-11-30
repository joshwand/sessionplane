// SessionMeta.launchCwd: the first recorded cwd that matches the transcript's
// project directory, independent of which cwd the last record carries.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { ClaudeStore, mangleProjectPath } from '../src/store.js';

const scratchDir = mkdtempSync(join(tmpdir(), 'sessionplane-launch-cwd-'));
const store = new ClaudeStore({ claudeDir: scratchDir });

afterAll(() => {
  rmSync(scratchDir, { recursive: true, force: true });
});

const line = (cwd: string, n: number): object => ({
  type: 'user',
  uuid: `u${n}`,
  parentUuid: null,
  cwd,
  timestamp: '2026-08-01T00:00:00.000Z',
  message: { role: 'user', content: 'hello' },
});

function write(launch: string, cwds: string[]): string {
  const dir = join(scratchDir, 'projects', mangleProjectPath(launch));
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'abc.jsonl');
  writeFileSync(path, cwds.map((c, i) => JSON.stringify(line(c, i))).join('\n') + '\n');
  return path;
}

describe('sessionMeta launchCwd', () => {
  it('keeps the launch cwd while cwd follows the last record into a worktree', async () => {
    const launch = '/Users/test/repo';
    const worktree = '/Users/test/repo/.claude/worktrees/agent-1';
    const meta = await store.sessionMeta(write(launch, [launch, worktree]));
    expect(meta?.cwd).toBe(worktree);
    expect(meta?.launchCwd).toBe(launch);
  });

  it('is absent when no recorded cwd matches the project directory', async () => {
    const dir = join(scratchDir, 'projects', '-elsewhere');
    mkdirSync(dir, { recursive: true });
    const path = join(dir, 'abc.jsonl');
    writeFileSync(path, JSON.stringify(line('/Users/test/other', 0)) + '\n');
    const meta = await store.sessionMeta(path);
    expect(meta?.launchCwd).toBeUndefined();
  });
});
