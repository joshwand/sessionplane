// SessionMeta permission-mode extraction: both 'permission-mode' marker lines
// and record-envelope permissionMode fields count, and the last one in file
// order wins.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { ClaudeStore } from '../src/store.js';

const scratchDir = mkdtempSync(join(tmpdir(), 'sessionplane-store-meta-'));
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

describe('sessionMeta turn count', () => {
  it('counts user prompts and ignores tool results and sidechains', async () => {
    const path = writeTranscript('turns.jsonl', [
      {
        type: 'user',
        uuid: 'u1',
        parentUuid: null,
        cwd: '/p',
        message: { role: 'user', content: 'first' },
      },
      {
        type: 'assistant',
        uuid: 'a1',
        parentUuid: 'u1',
        cwd: '/p',
        message: {
          role: 'assistant',
          model: 'claude-x',
          content: [
            { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/p/src/foo.ts' } },
          ],
        },
      },
      {
        type: 'user',
        uuid: 'u2',
        parentUuid: 'a1',
        cwd: '/p',
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }],
        },
      },
      {
        type: 'user',
        uuid: 'u3',
        parentUuid: 'a1',
        cwd: '/p',
        isSidechain: true,
        message: { role: 'user', content: 'subagent prompt' },
      },
      {
        type: 'user',
        uuid: 'u4',
        parentUuid: 'a1',
        cwd: '/p',
        message: { role: 'user', content: [{ type: 'text', text: 'second' }] },
      },
    ]);
    const meta = await store.sessionMeta(path);
    expect(meta?.turnCount).toBe(2);
  });

  it('a single-prompt transcript reports one turn', async () => {
    const path = writeTranscript('one-turn.jsonl', [
      {
        type: 'user',
        uuid: 'u1',
        parentUuid: null,
        cwd: '/p',
        message: { role: 'user', content: 'only' },
      },
    ]);
    const meta = await store.sessionMeta(path);
    expect(meta?.turnCount).toBe(1);
  });

  it('omits the count once the transcript outgrows the head scan', async () => {
    // The chosen semantics: exact or absent. Past the 256 KB head window the
    // middle of the file goes unread, so no count is reported rather than one
    // that silently omits turns. Heuristics about small sessions ("fewer than
    // two turns") stay correct because small files are always read whole.
    const filler = 'x'.repeat(4096);
    const lines: object[] = [];
    for (let i = 0; i < 80; i++) {
      lines.push({
        type: 'user',
        uuid: `u${i}`,
        parentUuid: null,
        cwd: '/p',
        message: { role: 'user', content: `${filler} ${i}` },
      });
    }
    const path = writeTranscript('big.jsonl', lines);
    const meta = await store.sessionMeta(path);
    expect(meta?.sizeBytes).toBeGreaterThan(256 * 1024);
    expect(meta?.turnCount).toBeUndefined();
  });
});

describe('sessionMeta last tool use', () => {
  it('reports the last tool call with its subject', async () => {
    const path = writeTranscript('tools.jsonl', [
      {
        type: 'assistant',
        uuid: 'a1',
        parentUuid: null,
        cwd: '/p',
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/p/a.ts' } }],
        },
      },
      {
        type: 'assistant',
        uuid: 'a2',
        parentUuid: 'a1',
        cwd: '/p',
        message: {
          role: 'assistant',
          content: [
            { type: 'text', text: 'now editing' },
            { type: 'tool_use', id: 't2', name: 'Edit', input: { file_path: '/p/src/foo.ts' } },
          ],
        },
      },
    ]);
    const meta = await store.sessionMeta(path);
    expect(meta?.lastToolUse).toEqual({
      name: 'Edit',
      target: '/p/src/foo.ts',
      targetField: 'file_path',
    });
  });

  it('prefers a Bash description over the raw command', async () => {
    const path = writeTranscript('bash.jsonl', [
      {
        type: 'assistant',
        uuid: 'a1',
        parentUuid: null,
        cwd: '/p',
        message: {
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: 't1',
              name: 'Bash',
              input: { command: 'pnpm -r test', description: 'running tests' },
            },
          ],
        },
      },
    ]);
    const meta = await store.sessionMeta(path);
    expect(meta?.lastToolUse).toEqual({
      name: 'Bash',
      target: 'running tests',
      targetField: 'description',
    });
  });

  it('a transcript with no tool calls reports none', async () => {
    const path = writeTranscript('no-tools.jsonl', [
      {
        type: 'user',
        uuid: 'u1',
        parentUuid: null,
        cwd: '/p',
        message: { role: 'user', content: 'hi' },
      },
    ]);
    const meta = await store.sessionMeta(path);
    expect(meta?.lastToolUse).toBeUndefined();
  });
});
