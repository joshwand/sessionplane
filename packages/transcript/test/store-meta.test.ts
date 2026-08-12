// SessionMeta permission-mode extraction: both 'permission-mode' marker lines
// and record-envelope permissionMode fields count, and the last one in file
// order wins.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { ClaudeStore } from '../src/store.js';

const scratchDir = mkdtempSync(join(tmpdir(), 'vsagent-store-meta-'));
const store = new ClaudeStore({ claudeDir: scratchDir });

afterAll(() => {
  rmSync(scratchDir, { recursive: true, force: true });
});

function writeTranscript(name: string, lines: object[]): string {
  const path = join(scratchDir, name);
  writeFileSync(path, lines.map((line) => JSON.stringify(line)).join('\n') + '\n');
  return path;
}

const userLine = (permissionMode: string): object => ({
  type: 'user',
  uuid: 'u1',
  parentUuid: null,
  cwd: '/Users/test/beta',
  timestamp: '2026-08-01T00:00:00.000Z',
  permissionMode,
  message: { role: 'user', content: 'hello' },
});

describe('sessionMeta permission mode', () => {
  it('a user envelope after a permission-mode marker wins', async () => {
    const path = writeTranscript('marker-then-envelope.jsonl', [
      { type: 'permission-mode', permissionMode: 'acceptEdits' },
      userLine('plan'),
    ]);
    const meta = await store.sessionMeta(path);
    expect(meta?.permissionMode).toBe('plan');
  });

  it('a permission-mode marker after a user envelope wins', async () => {
    const path = writeTranscript('envelope-then-marker.jsonl', [
      userLine('plan'),
      { type: 'permission-mode', permissionMode: 'acceptEdits' },
    ]);
    const meta = await store.sessionMeta(path);
    expect(meta?.permissionMode).toBe('acceptEdits');
  });

  it('a transcript without any permission mode reports none', async () => {
    const path = writeTranscript('no-mode.jsonl', [
      {
        type: 'user',
        uuid: 'u1',
        parentUuid: null,
        cwd: '/Users/test/beta',
        message: { role: 'user', content: 'hello' },
      },
    ]);
    const meta = await store.sessionMeta(path);
    expect(meta?.permissionMode).toBeUndefined();
  });

  it('the subagents fixture reports its last permission-mode value', async () => {
    // The fixture carries markers acceptEdits then plan, with a plan envelope
    // in between; the final marker wins.
    const fixture = join(
      dirname(fileURLToPath(import.meta.url)),
      'fixtures',
      'subagents.jsonl',
    );
    const meta = await store.sessionMeta(fixture);
    expect(meta?.permissionMode).toBe('plan');
  });
});
