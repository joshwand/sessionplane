// Read-state pruning must not treat a failed Codex listing as proof that
// Codex sessions are gone, while Claude pruning keeps working.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Session } from '@sessionplane/protocol';

import type { CodexCatalog } from '../src/codex-catalog.js';
import { DaemonServer } from '../src/server.js';

const root = mkdtempSync(join(tmpdir(), 'sessionplane-read-prune-'));
const projectDir = join(root, '.claude', 'projects', '-Users-test-prune');
const stateDir = join(root, '.sessionplane');
const CLAUDE_ID = 'bbbbbbbb-0000-0000-0000-000000000001';
const CODEX_ID = 'codex-thread-1';
const STATE_FILE = join(stateDir, 'read-state.json');

const codexSession: Session = {
  sessionId: CODEX_ID,
  provider: 'codex',
  project: { rootPath: '/Users/test/prune', name: 'prune' },
  title: 'codex',
  status: 'done',
  liveness: 'cold',
  lastActivityAt: new Date().toISOString(),
};

let codexFails = false;
let codexListed: Session[] = [codexSession];
/** Per-call overrides consumed in call order: reject, or resolve after a delay. */
const codexCalls: ('fail' | 'slow-ok')[] = [];
let server: DaemonServer;
let port: number;
let token: string;

beforeAll(async () => {
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(
    join(projectDir, `${CLAUDE_ID}.jsonl`),
    JSON.stringify({
      type: 'user',
      uuid: 'u1',
      parentUuid: null,
      cwd: '/Users/test/prune',
      timestamp: '2026-08-01T00:00:00.000Z',
      message: { role: 'user', content: 'hi' },
    }) + '\n',
  );
  const catalog = {
    close() {},
    async getAvailability() {
      return { state: 'available' };
    },
    async listSessions() {
      const next = codexCalls.shift();
      if (next === 'fail') throw new Error('app-server down');
      if (next === 'slow-ok') await new Promise((r) => setTimeout(r, 150));
      if (codexFails) throw new Error('app-server down');
      return codexListed;
    },
    async findSession(id: string) {
      return id === CODEX_ID ? codexSession : undefined;
    },
  } as unknown as CodexCatalog;
  server = new DaemonServer(
    { claudeDir: join(root, '.claude'), claudeStateFile: join(root, '.claude.json'), stateDir, codexHome: undefined },
    undefined,
    { codexCatalog: catalog },
  );
  const info = await server.listen();
  port = info.port;
  token = info.token;
});

afterAll(async () => {
  await server.close();
  rmSync(root, { recursive: true, force: true });
});

async function call<T>(method: string, params: unknown = {}): Promise<T> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc?token=${token}`);
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  const response = await new Promise<{ result?: T; error?: { message: string } }>((resolve) => {
    socket.on('message', (data) => {
      const message = JSON.parse(String(data));
      if (message.id === 1) resolve(message);
    });
    socket.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }));
  });
  socket.close();
  if (response.error) throw new Error(response.error.message);
  return response.result as T;
}

const records = () => JSON.parse(readFileSync(STATE_FILE, 'utf8')).sessions as Record<string, unknown>;

describe('read-state pruning with a failing Codex listing', () => {
  it('keeps Codex records while Codex fails but still prunes Claude records', async () => {
    await call('sessions.list');
    await call('sessions.markRead', { sessionIds: [CLAUDE_ID, CODEX_ID], read: false });
    expect(Object.keys(records()).sort()).toEqual([CLAUDE_ID, CODEX_ID].sort());

    codexFails = true;
    unlinkSync(join(projectDir, `${CLAUDE_ID}.jsonl`));
    server.sessions.invalidate();
    await call('sessions.list');
    expect(records()[CLAUDE_ID]).toBeUndefined();
    expect(records()[CODEX_ID]).toBeDefined();
  });

  it('prunes Codex records once Codex lists completely without the session', async () => {
    codexFails = false;
    codexListed = [];
    await call('sessions.list');
    expect(records()[CODEX_ID]).toBeUndefined();
  });

  it('does not let a concurrent successful listing vouch for a failed one', async () => {
    codexListed = [codexSession];
    await call('sessions.markRead', { sessionIds: [CODEX_ID], read: false });
    codexListed = [];
    // The first listing fails at once; the second succeeds later but, being a
    // separate call, must not change what the first call concludes.
    codexCalls.push('fail', 'slow-ok');
    const failing = call('sessions.list');
    await new Promise((r) => setTimeout(r, 20));
    const succeeding = call('sessions.list');
    await failing;
    expect(records()[CODEX_ID]).toBeDefined();
    await succeeding;
  });
});
