// A sidecar's mtime speaks for the session only where nothing better is
// answering. A live process file is CC's own report of what the session is
// doing, written by the process doing it, and it stays authoritative even
// when a subagent's file was touched moments ago — a turn that just finished
// leaves a warm sidecar behind for the rest of the freshness window, and
// promoting on that would have every delegated turn end in a false "running".

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { mangleProjectPath } from '@vsagent/transcript';
import type { Session } from '@vsagent/protocol';

import { DaemonServer } from '../src/server.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'vsagent-sidecar-status-'));
const CLAUDE_DIR = join(fixtureRoot, '.claude');
const PROJECT_CWD = '/Users/test/sidecarstatus';
const SESSION = 'a9a9a9a9-1111-2222-3333-444444444444';
const AGENT = 'd2020202020202020';

let server: DaemonServer;
let port: number;
let token: string;

function line(record: Record<string, unknown>): string {
  return JSON.stringify(record);
}

beforeAll(async () => {
  const projectDir = join(CLAUDE_DIR, 'projects', mangleProjectPath(PROJECT_CWD));
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(
    join(projectDir, `${SESSION}.jsonl`),
    [
      line({
        type: 'user',
        uuid: 'u1',
        parentUuid: null,
        sessionId: SESSION,
        cwd: PROJECT_CWD,
        timestamp: '2026-08-14T00:00:00.000Z',
        message: { role: 'user', content: 'delegate it' },
      }),
      line({
        type: 'assistant',
        uuid: 'a1',
        parentUuid: 'u1',
        sessionId: SESSION,
        cwd: PROJECT_CWD,
        timestamp: '2026-08-14T00:00:01.000Z',
        message: {
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: 'toolu_sidecar_status',
              name: 'Agent',
              input: { subagent_type: 'Explore', description: 'read the store' },
            },
          ],
        },
      }),
    ].join('\n') + '\n',
  );

  // A sidecar written just now: on its own this is what promotes the session.
  const subagentsDir = join(projectDir, SESSION, 'subagents');
  mkdirSync(subagentsDir, { recursive: true });
  writeFileSync(join(subagentsDir, `agent-${AGENT}.jsonl`), '');
  writeFileSync(
    join(subagentsDir, `agent-${AGENT}.meta.json`),
    JSON.stringify({ agentType: 'Explore', description: 'read the store' }),
  );

  // The live process file CC keeps for the session, saying it is idle. No
  // procStart, so the observer validates it on PID liveness alone and this
  // process stands in for the CLI.
  const sessionsDir = join(CLAUDE_DIR, 'sessions');
  mkdirSync(sessionsDir, { recursive: true });
  writeFileSync(
    join(sessionsDir, `${process.pid}.json`),
    JSON.stringify({ pid: process.pid, sessionId: SESSION, status: 'idle' }),
  );

  server = new DaemonServer({
    claudeDir: CLAUDE_DIR,
    claudeStateFile: join(fixtureRoot, '.claude.json'),
    vsagentDir: join(fixtureRoot, '.vsagent'),
  });
  const info = await server.listen();
  port = info.port;
  token = info.token;
  await server.observer.refresh();
});

async function call<T>(method: string, params: unknown = {}): Promise<T> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc?token=${token}`);
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  try {
    socket.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }));
    return await new Promise<T>((resolve, reject) => {
      socket.on('message', (data) => {
        const message = JSON.parse(String(data));
        if (message.id !== 1) return;
        if (message.error) reject(new Error(JSON.stringify(message.error)));
        else resolve(message.result as T);
      });
    });
  } finally {
    socket.close();
  }
}

afterAll(async () => {
  await server.close();
  rmSync(fixtureRoot, { recursive: true, force: true });
});

describe('a session whose live process reports on itself', () => {
  it('keeps the status its process file gives it, warm sidecar or not', async () => {
    const listed = await call<Session[]>('sessions.list');
    const session = listed.find((s) => s.sessionId === SESSION);
    expect(session).toBeDefined();
    expect(session?.status).toBe('idle');
    // The row is still promoted: the sidecar is fresh, and what it reports is
    // the subagent, which is a different question from what the parent is
    // doing.
    expect(session?.tasks?.find((task) => task.taskId === AGENT)?.state).toBe('running');
  });
});
