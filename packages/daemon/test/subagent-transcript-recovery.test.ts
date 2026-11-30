// sessions.subagentTranscript, for a sidecar whose sidecar read is
// tail-bounded: the RPC must carry the true first timestamp and the full
// span, not the shortened ones a tail-only read would report. Mirrors the
// fixture technique in packages/transcript/test/sidecar.test.ts's
// "loadSidecarChain start recovery" and the RPC-path setup in
// task-rpc.test.ts's "sessions.subagentTranscript" describe block.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { mangleProjectPath } from '@sessionplane/transcript';
import type { ChainSummary, ChatItem } from '@sessionplane/protocol';

import { DaemonServer } from '../src/server.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-subagent-recovery-'));
const CLAUDE_DIR = join(fixtureRoot, '.claude');
const PROJECT_CWD = '/Users/test/recovery';
const SESSION = 'aaaaaaaa-5555-6666-7777-888888888888';
const AGENT = 'a9090909090909090';
const TOOL_USE = 'toolu_long_recovery';

// A long run whose tail-bounded read drops the beginning: same shape as the
// transcript package's own recovery fixture, sized down so the forced
// SESSIONPLANE_SIDECAR_MAX_BYTES window below genuinely truncates it.
const BEGAN_AT = '2026-08-13T00:00:00.000Z';
const ENDED_AT = '2026-08-13T02:00:00.000Z';
const RECORDS = 200;
const WINDOW_BYTES = 8 * 1024;

let server: DaemonServer;
let port: number;
let token: string;

function line(record: Record<string, unknown>): string {
  return JSON.stringify(record);
}

beforeAll(async () => {
  // Force the RPC handler's byte cap down for this whole process so the
  // fixture below can stay small while still exercising the truncated path.
  process.env.SESSIONPLANE_SIDECAR_MAX_BYTES = String(WINDOW_BYTES);

  const projectDir = join(CLAUDE_DIR, 'projects', mangleProjectPath(PROJECT_CWD));
  mkdirSync(projectDir, { recursive: true });

  const transcriptPath = join(projectDir, `${SESSION}.jsonl`);
  writeFileSync(
    transcriptPath,
    [
      line({
        type: 'user',
        uuid: 'u1',
        parentUuid: null,
        sessionId: SESSION,
        cwd: PROJECT_CWD,
        timestamp: BEGAN_AT,
        message: { role: 'user', content: 'delegate the long one' },
      }),
      line({
        type: 'assistant',
        uuid: 'a1',
        parentUuid: 'u1',
        sessionId: SESSION,
        cwd: PROJECT_CWD,
        timestamp: BEGAN_AT,
        message: {
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: TOOL_USE,
              name: 'Agent',
              input: { subagent_type: 'general-purpose', description: 'the long one' },
            },
          ],
        },
      }),
    ].join('\n') + '\n',
  );

  const subagentsDir = join(projectDir, SESSION, 'subagents');
  mkdirSync(subagentsDir, { recursive: true });

  const began = Date.parse(BEGAN_AT);
  const step = (Date.parse(ENDED_AT) - began) / (RECORDS - 1);
  const records: Record<string, unknown>[] = [
    {
      type: 'user',
      uuid: 'long-0',
      parentUuid: null,
      isSidechain: true,
      sessionId: SESSION,
      timestamp: BEGAN_AT,
      message: { role: 'user', content: 'go look' },
    },
  ];
  for (let i = 1; i < RECORDS; i += 1) {
    records.push({
      type: 'assistant',
      uuid: `long-${i}`,
      parentUuid: `long-${i - 1}`,
      isSidechain: true,
      sessionId: SESSION,
      timestamp: new Date(began + step * i).toISOString(),
      message: { role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(200) }] },
    });
  }
  writeFileSync(join(subagentsDir, `agent-${AGENT}.jsonl`), records.map(line).join('\n') + '\n');
  writeFileSync(
    join(subagentsDir, `agent-${AGENT}.meta.json`),
    JSON.stringify({
      agentType: 'general-purpose',
      description: 'the long one',
      toolUseId: TOOL_USE,
      spawnDepth: 1,
    }),
  );

  server = new DaemonServer({
    claudeDir: CLAUDE_DIR,
    claudeStateFile: join(fixtureRoot, '.claude.json'),
    stateDir: join(fixtureRoot, '.sessionplane'),
  });
  const info = await server.listen();
  port = info.port;
  token = info.token;
});

afterAll(async () => {
  delete process.env.SESSIONPLANE_SIDECAR_MAX_BYTES;
  await server.close();
  rmSync(fixtureRoot, { recursive: true, force: true });
});

async function connect() {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc?token=${token}`);
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  let nextId = 1;
  const pending = new Map<
    number,
    (v: { result?: unknown; error?: { code: number; message: string } }) => void
  >();
  socket.on('message', (data) => {
    const m = JSON.parse(String(data));
    if (m.id !== undefined) pending.get(m.id)?.(m);
  });
  return {
    close: () => socket.close(),
    async call<T>(method: string, params: unknown = {}): Promise<T> {
      const id = nextId++;
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      const response = await new Promise<{
        result?: unknown;
        error?: { code: number; message: string };
      }>((resolve) => pending.set(id, resolve));
      if (response.error) throw new Error(`${response.error.code}: ${response.error.message}`);
      return response.result as T;
    },
  };
}

interface SubagentTranscriptResult {
  agentId: string;
  toolUseId?: string;
  items: ChatItem[];
  summary: ChainSummary;
}

describe('sessions.subagentTranscript, tail-bounded sidecar', () => {
  it('carries the recovered start and the full span, not the truncated window', async () => {
    const client = await connect();
    const result = await client.call<SubagentTranscriptResult>('sessions.subagentTranscript', {
      sessionId: SESSION,
      toolUseId: TOOL_USE,
    });

    // The read really was truncated: the earliest record surviving in the
    // window is after the real start.
    const survivingFirst = result.items.find((item) => item.timestamp !== undefined)?.timestamp;
    expect(survivingFirst).toBeDefined();
    expect(Date.parse(survivingFirst as string)).toBeGreaterThan(Date.parse(BEGAN_AT));

    expect(result.summary.startedAt).toBe(BEGAN_AT);
    expect(result.summary.elapsedMs).toBe(Date.parse(ENDED_AT) - Date.parse(BEGAN_AT));
    client.close();
  });
});
