import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';

import { mangleProjectPath } from '@vsagent/transcript';

import { DaemonServer } from '../src/server.js';

const ROOT = '11111111-1111-1111-1111-111111111111';
const CWD = '/tmp/task-tree-root';
const CHILD = 'a1010101010101010';
const servers: DaemonServer[] = [];

afterEach(async () => { await Promise.all(servers.splice(0).map(server => server.close())); });

async function start(enabled: boolean, corrupt = false) {
  const dir = mkdtempSync(join(tmpdir(), 'vsagent-task-tree-rpc-'));
  const claudeDir = join(dir, '.claude');
  const project = join(claudeDir, 'projects', mangleProjectPath(CWD));
  mkdirSync(join(project, ROOT, 'subagents'), { recursive: true });
  writeFileSync(join(project, `${ROOT}.jsonl`), JSON.stringify({
    type: 'user', uuid: 'root-user', parentUuid: null, sessionId: ROOT, cwd: CWD,
    timestamp: '2026-09-07T00:00:00.000Z', message: { role: 'user', content: 'root' },
  }) + '\n');
  writeFileSync(join(project, ROOT, 'subagents', `agent-${CHILD}.jsonl`), JSON.stringify({
    type: 'user', uuid: 'child-user', parentUuid: null, sessionId: ROOT, isSidechain: true,
    timestamp: '2026-09-07T00:00:01.000Z', message: { role: 'user', content: 'child' },
  }) + '\n');
  const vsagentDir = join(dir, '.vsagent');
  if (corrupt) { mkdirSync(vsagentDir, { recursive: true }); writeFileSync(join(vsagentDir, 'task-registry.json'), '{bad'); }
  const server = new DaemonServer({ claudeDir, claudeStateFile: join(dir, '.claude.json'), vsagentDir }, undefined, { taskTreeEnabled: enabled });
  servers.push(server);
  const info = await server.listen();
  return { server, info, dir };
}

async function call(port: number, token: string, method: string, params: unknown) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc?token=${token}`);
  await new Promise<void>((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  const reply = await new Promise<{ result?: any; error?: { code: number; message: string } }>((resolve) => {
    socket.once('message', data => resolve(JSON.parse(String(data))));
    socket.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }));
  });
  socket.close();
  return reply;
}

describe('task tree RPC feature gate', () => {
  it('does not advertise or initialize the tree when disabled or corrupt', async () => {
    const off = await start(false);
    expect((await call(off.info.port, off.info.token, 'daemon.status', {})).result.capabilities).toBeUndefined();
    expect((await call(off.info.port, off.info.token, 'tasks.list', { rootSessionId: ROOT })).error?.code).toBe(-32601);
    const bad = await start(true, true);
    expect((await call(bad.info.port, bad.info.token, 'daemon.status', {})).result.capabilities).toBeUndefined();
  });

  it('projects an actual Claude sidecar and keeps stop read-only', async () => {
    const { info } = await start(true);
    const listed = await call(info.port, info.token, 'tasks.list', { rootSessionId: ROOT, limit: 1 });
    expect(listed.result.nodes).toHaveLength(1);
    expect(listed.result.nodes[0].summary.taskId).toBe(CHILD);
    const ref = listed.result.nodes[0].ref;
    expect((await call(info.port, info.token, 'tasks.stop', { ref })).error?.code).toBe(-32012);
    expect((await call(info.port, info.token, 'tasks.list', { rootSessionId: '', limit: 0 })).error?.code).toBe(-32602);
  });
});
