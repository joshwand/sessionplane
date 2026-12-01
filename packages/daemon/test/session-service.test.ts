// SessionService: where a session's diffStat comes from, and what the service
// forgets when a transcript disappears.

import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { SessionService } from '../src/sessions.js';
import type { DaemonEnv } from '../src/env.js';

const root = mkdtempSync(join(tmpdir(), 'sessionplane-session-service-'));
const claudeDir = join(root, '.claude');
const projectDir = join(claudeDir, 'projects', '-Users-test-beta');
const PROJECT_CWD = '/Users/test/beta';
mkdirSync(projectDir, { recursive: true });

const env: DaemonEnv = {
  claudeDir,
  claudeStateFile: join(root, '.claude.json'),
  stateDir: join(root, '.sessionplane'),
};

afterAll(() => rmSync(root, { recursive: true, force: true }));

function promptRecord(text: string): object {
  return {
    type: 'user',
    uuid: `u-${text}`,
    parentUuid: null,
    cwd: PROJECT_CWD,
    timestamp: '2026-08-01T00:00:00.000Z',
    message: { role: 'user', content: text },
  };
}

function editRecord(filePath: string, added: number, removed: number): object {
  const lines = [
    ...Array.from({ length: removed }, (_unused, i) => `-old ${i}`),
    ...Array.from({ length: added }, (_unused, i) => `+new ${i}`),
  ];
  return {
    type: 'user',
    uuid: `e-${filePath}-${added}`,
    parentUuid: null,
    cwd: PROJECT_CWD,
    timestamp: '2026-08-01T00:00:02.000Z',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
    toolUseResult: {
      filePath,
      structuredPatch: [{ oldStart: 1, oldLines: removed, newStart: 1, newLines: added, lines }],
    },
  };
}

function toolRecord(): object {
  return {
    type: 'assistant',
    uuid: 'a-tool',
    parentUuid: null,
    cwd: PROJECT_CWD,
    timestamp: '2026-08-01T00:00:01.000Z',
    message: {
      role: 'assistant',
      model: 'claude-x',
      content: [{ type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: '/x/a.ts' } }],
    },
  };
}

function writeSession(sessionId: string, records: object[]): string {
  const path = join(projectDir, `${sessionId}.jsonl`);
  writeFileSync(path, records.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return path;
}

describe('SessionService diffStat', () => {
  it('serves the store\'s exact totals on the first list, with no background scan', async () => {
    // The index only ever answers on a later call, so a caller that needs the
    // number now — the client deciding whether a session is archivable — got
    // nothing on the first pass and something different on the second.
    const sessionId = '11111111-1111-1111-1111-111111111111';
    writeSession(sessionId, [promptRecord('go'), editRecord('/x/a.ts', 4, 1)]);
    const service = new SessionService(env);
    const sessions = await service.listSessions();
    expect(sessions.find((s) => s.sessionId === sessionId)?.diffStat).toEqual({
      added: 4,
      removed: 1,
      files: 1,
    });
    service.diffStats.dispose();
  });

  it('reports a proven zero for an old session that edited nothing', async () => {
    // This is the whole point: the index refuses to scan anything idle past a
    // week, so an old session used to have no diffStat at all — and the
    // extension only auto-archives sessions that have one.
    const sessionId = '22222222-2222-2222-2222-222222222222';
    writeSession(sessionId, [promptRecord('just asking')]);
    const service = new SessionService(env);
    const sessions = await service.listSessions();
    expect(sessions.find((s) => s.sessionId === sessionId)?.diffStat).toEqual({
      added: 0,
      removed: 0,
      files: 0,
    });
    service.diffStats.dispose();
  });
});

describe('SessionService last-tool bookkeeping', () => {
  it('forgets a session whose transcript is gone', async () => {
    const sessionId = '33333333-3333-3333-3333-333333333333';
    const path = writeSession(sessionId, [promptRecord('go'), toolRecord()]);
    const service = new SessionService(env);
    await service.listSessions();
    expect(service.lastToolUse(sessionId)?.name).toBe('Edit');

    unlinkSync(path);
    service.invalidate();
    await service.listSessions();
    expect(service.lastToolUse(sessionId)).toBeUndefined();
    service.diffStats.dispose();
  });
});
