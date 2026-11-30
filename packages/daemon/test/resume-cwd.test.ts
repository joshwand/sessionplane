import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it, vi } from 'vitest';

vi.unmock('../src/resume-cwd.js');

import { missingCwdMessage, resolveResumeCwd } from '../src/resume-cwd.js';

const root = mkdtempSync(join(tmpdir(), 'sessionplane-resume-cwd-'));
const launch = join(root, 'repo');
const deleted = join(launch, '.claude', 'worktrees', 'agent-gone');
mkdirSync(launch, { recursive: true });

afterAll(() => rmSync(root, { recursive: true, force: true }));

const project = (rootPath: string) => ({ rootPath, name: 'p' });

describe('resolveResumeCwd', () => {
  it('uses the last recorded cwd while it exists', () => {
    expect(resolveResumeCwd({ project: project(launch), launchCwd: launch })).toEqual({ cwd: launch });
  });

  it('falls back to the launch cwd when the last cwd was deleted', () => {
    expect(resolveResumeCwd({ project: project(deleted), launchCwd: launch })).toEqual({ cwd: launch });
  });

  it('reports every missing directory when none is usable', () => {
    const gone = join(root, 'gone');
    const result = resolveResumeCwd({ project: project(deleted), launchCwd: gone });
    expect(result).toEqual({ missing: [deleted, gone] });
    expect(missingCwdMessage('s1', [deleted, gone])).toContain(deleted);
  });

  it('reports the last cwd alone when no launch cwd is known', () => {
    expect(resolveResumeCwd({ project: project(deleted) })).toEqual({ missing: [deleted] });
  });
});
