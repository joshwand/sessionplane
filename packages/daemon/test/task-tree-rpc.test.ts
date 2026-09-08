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
const GRANDCHILD = 'a2020202020202020';
const servers: DaemonServer[] = [];

afterEach(async () => { await Promise.all(servers.splice(0).map(server => server.close())); });

async function start(enabled: boolean, corrupt = false) {
  const dir = mkdtempSync(join(tmpdir(), 'vsagent-task-tree-rpc-'));
  const claudeDir = join(dir, '.claude');
  const project = join(claudeDir, 'projects', mangleProjectPath(CWD));
  mkdirSync(join(project, ROOT, 'subagents'), { recursive: true });
  const record = (type: string, uuid: string, content: unknown) => JSON.stringify({ type, uuid, parentUuid: null, sessionId: ROOT, cwd: CWD, isSidechain: type === 'user' && uuid !== 'root-user', timestamp: '2026-09-07T00:00:00.000Z', message: { role: type === 'assistant' ? 'assistant' : 'user', content } });
  writeFileSync(join(project, `${ROOT}.jsonl`), [
    record('user', 'root-user', 'root'),
    record('assistant', 'root-call', [{ type: 'tool_use', id: 'spawn-a', name: 'Agent', input: { description: 'A' } }]),
    record('user', 'root-result', [{ type: 'tool_result', tool_use_id: 'spawn-a', content: `agentId: ${CHILD}` }]),
  ].join('\n') + '\n');
  writeFileSync(join(project, ROOT, 'subagents', `agent-${CHILD}.jsonl`), [
    record('user', 'child-user', 'child'),
    record('assistant', 'child-call', [{ type: 'tool_use', id: 'spawn-b', name: 'Agent', input: { description: 'B' } }]),
    record('user', 'child-result', [{ type: 'tool_result', tool_use_id: 'spawn-b', content: `agentId: ${GRANDCHILD}` }]),
  ].join('\n') + '\n');
  writeFileSync(join(project, ROOT, 'subagents', `agent-${GRANDCHILD}.jsonl`), record('user', 'grandchild-user', 'grandchild') + '\n');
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
    const listed = await call(info.port, info.token, 'tasks.list', { rootSessionId: ROOT, limit: 10 });
    expect(listed.result.nodes).toHaveLength(2);
    const child = listed.result.nodes.find((node: any) => node.summary.taskId === CHILD);
    const grandchild = listed.result.nodes.find((node: any) => node.summary.taskId === GRANDCHILD);
    expect(grandchild.parent.ref).toEqual(child.ref);
    const ref = child.ref;
    expect((await call(info.port, info.token, 'tasks.stop', { ref })).error?.code).toBe(-32012);
    expect((await call(info.port, info.token, 'tasks.list', { rootSessionId: '', limit: 0 })).error?.code).toBe(-32602);
  });
});
