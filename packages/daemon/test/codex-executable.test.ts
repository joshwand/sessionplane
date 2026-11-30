import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  CODEX_EXECUTABLE_ENV,
  findExecutable,
  isCodexInstalled,
} from '../src/runners/codex-executable.js';
import { CODEX_NOT_INSTALLED_MESSAGE, CodexAppServerTransport } from '../src/runners/codex-app-server.js';

function dirWithExecutable(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'sessionplane-codex-exe-'));
  const file = join(dir, name);
  writeFileSync(file, '#!/bin/sh\nexit 0\n');
  chmodSync(file, 0o755);
  return dir;
}

describe('codex executable resolution', () => {
  it('finds a command name on PATH', () => {
    const dir = dirWithExecutable('codex');
    expect(findExecutable('codex', { PATH: dir })).toBe(join(dir, 'codex'));
  });

  it('returns undefined when the command is absent', () => {
    expect(findExecutable('codex', { PATH: mkdtempSync(join(tmpdir(), 'sessionplane-empty-')) })).toBeUndefined();
  });

  it('honours an explicit executable path', () => {
    const dir = dirWithExecutable('codex-custom');
    const full = join(dir, 'codex-custom');
    expect(isCodexInstalled({ PATH: '', [CODEX_EXECUTABLE_ENV]: full })).toBe(true);
    expect(isCodexInstalled({ PATH: '', [CODEX_EXECUTABLE_ENV]: `${full}-missing` })).toBe(false);
  });

  it('reports a missing CLI instead of spawning it', async () => {
    const transport = new CodexAppServerTransport({
      executable: join(mkdtempSync(join(tmpdir(), 'sessionplane-empty-')), 'codex'),
    });
    await expect(transport.connect()).rejects.toThrow(CODEX_NOT_INSTALLED_MESSAGE);
  });
});
