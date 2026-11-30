import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@sessionplane/protocol';
import { mangleProjectPath } from '@sessionplane/transcript';
import type { CodexCatalog } from '../src/codex-catalog.js';
import { DaemonServer } from '../src/server.js';

const ROOT = '11111111-1111-1111-1111-111111111111'; const CWD = '/tmp/task-tree-root';
const CHILD = 'a1010101010101010'; const GRANDCHILD = 'a2020202020202020';
const CODEX_ROOT = 'codex-root'; const CODEX_A = 'codex-a'; const CODEX_B = 'codex-b';
const servers: DaemonServer[] = []; const dirs: string[] = [];
type Reply = { result?: any; error?: { code: number; message: string } }; type Notice = { method: string; params: any };

afterEach(async () => { await Promise.all(servers.splice(0).map(server => server.close())); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

async function connect(port: number, token: string) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc?token=${token}`);
  await new Promise<void>((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  const notices: Notice[] = []; const replies = new Map<number, (reply: Reply) => void>(); let id = 0;
  socket.on('message', data => { const message = JSON.parse(String(data)) as Reply & { id?: number; method?: string; params?: unknown }; if (message.method !== undefined) notices.push({ method: message.method, params: message.params }); if (message.id !== undefined) replies.get(message.id)?.(message); });
  return {
    notices,
    async call(method: string, params: unknown = {}): Promise<Reply> { const requestId = ++id; socket.send(JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params })); return await new Promise<Reply>((resolve, reject) => { const timeout = setTimeout(() => { replies.delete(requestId); reject(new Error(`timed out waiting for ${method}`)); }, 2_000); replies.set(requestId, reply => { clearTimeout(timeout); replies.delete(requestId); resolve(reply); }); }); },
    async close(): Promise<void> { if (socket.readyState === WebSocket.CLOSED) return; await new Promise<void>(resolve => { socket.once('close', () => resolve()); socket.close(); }); },
  };
}

function claudeFixture(dir: string): void {
  const project = join(dir, '.claude', 'projects', mangleProjectPath(CWD)); mkdirSync(join(project, ROOT, 'subagents'), { recursive: true });
  const record = (type: string, uuid: string, content: unknown) => JSON.stringify({ type, uuid, parentUuid: null, sessionId: ROOT, cwd: CWD, isSidechain: type === 'user' && uuid !== 'root-user', timestamp: '2026-09-07T00:00:00.000Z', message: { role: type === 'assistant' ? 'assistant' : 'user', content } });
  writeFileSync(join(project, `${ROOT}.jsonl`), [record('user', 'root-user', 'root'), record('assistant', 'root-call', [{ type: 'tool_use', id: 'spawn-a', name: 'Agent', input: { description: 'A' } }]), record('user', 'root-result', [{ type: 'tool_result', tool_use_id: 'spawn-a', content: `agentId: ${CHILD}` }])].join('\n') + '\n');
  writeFileSync(join(project, ROOT, 'subagents', `agent-${CHILD}.jsonl`), [record('user', 'child-user', 'child'), record('assistant', 'child-call', [{ type: 'tool_use', id: 'spawn-b', name: 'Agent', input: { description: 'B' } }]), record('user', 'child-result', [{ type: 'tool_result', tool_use_id: 'spawn-b', content: `agentId: ${GRANDCHILD}` }])].join('\n') + '\n');
  writeFileSync(join(project, ROOT, 'subagents', `agent-${GRANDCHILD}.jsonl`), record('user', 'grandchild-user', 'grandchild') + '\n');
}
function thread(id: string, parent: string, status: string) { return { id, parentThreadId: parent, source: { subAgent: { thread_spawn: { parent_thread_id: parent, depth: 1 } } }, status: { type: status }, name: id, sessionId: 'task-group' }; }
function codexFixture(dir: string) {
  let threads = [thread(CODEX_A, CODEX_ROOT, 'active'), thread(CODEX_B, CODEX_A, 'active')];
  const session: Session = { sessionId: CODEX_ROOT, provider: 'codex', project: { rootPath: dir, name: 'task-tree' }, title: 'root', status: 'done', liveness: 'cold', lastActivityAt: '2026-09-07T00:00:00.000Z', transcriptPath: `codex:${CODEX_ROOT}` };
  const catalog = { close() {}, async getAvailability() { return { state: 'available' }; }, async listSessions(projectPath?: string) { return projectPath === undefined || projectPath === dir ? [session] : []; }, async findSession(id: string) { return id === CODEX_ROOT ? session : undefined; } } as unknown as CodexCatalog;
  const calls: { method: string; params: any }[] = []; const request = async (method: string, params: any) => { calls.push({ method, params }); if (method === 'thread/read') return { thread: { id: params.threadId, sessionId: 'task-group' } }; if (method === 'thread/list') return { data: threads, nextCursor: null }; throw new Error(`unexpected provider request ${method}`); };
  return { catalog, calls, request, setThreads: (next: any[]) => { threads = next; } };
}
async function start(dir: string, enabled: boolean, options: ConstructorParameters<typeof DaemonServer>[2] = {}) { const server = new DaemonServer({ claudeDir: join(dir, '.claude'), claudeStateFile: join(dir, '.claude.json'), stateDir: join(dir, '.sessionplane') }, undefined, { ...options, taskTreeEnabled: enabled }); servers.push(server); return { server, info: await server.listen() }; }

describe('task tree RPC feature gate and Claude projection', () => {
  it('does not initialize disabled/corrupt stores, preserves corruption, and validates RPC errors', async () => {
    const offDir = mkdtempSync(join(tmpdir(), 'sessionplane-task-tree-rpc-')); dirs.push(offDir); claudeFixture(offDir); const off = await start(offDir, false, { detachedJobsEnabled: false }); const offClient = await connect(off.info.port, off.info.token);
    expect((await offClient.call('daemon.status')).result.capabilities).toEqual({ modelShortlist: { rpcVersion: 1 } }); expect((await offClient.call('tasks.list', { rootSessionId: ROOT })).error?.code).toBe(-32601); expect(() => readFileSync(join(offDir, '.sessionplane', 'task-registry.json'))).toThrow(); await offClient.close();
    const corruptDir = mkdtempSync(join(tmpdir(), 'sessionplane-task-tree-rpc-')); dirs.push(corruptDir); claudeFixture(corruptDir); mkdirSync(join(corruptDir, '.sessionplane'), { recursive: true }); writeFileSync(join(corruptDir, '.sessionplane', 'task-registry.json'), '{bad');
    const corrupt = await start(corruptDir, true, { detachedJobsEnabled: false }); const corruptClient = await connect(corrupt.info.port, corrupt.info.token); expect((await corruptClient.call('daemon.status')).result.capabilities).toEqual({ modelShortlist: { rpcVersion: 1 } }); expect(readFileSync(join(corruptDir, '.sessionplane', 'task-registry.json'), 'utf8')).toBe('{bad'); await corruptClient.close();
  });
  it('serves the real Claude A → B projection and rejects malformed, stale, and missing references', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sessionplane-task-tree-rpc-')); dirs.push(dir); claudeFixture(dir); const { info } = await start(dir, true); const client = await connect(info.port, info.token);
    expect((await client.call('daemon.status')).result.capabilities.taskTree).toMatchObject({ rpcVersion: 1, storeVersion: 1 }); const listed = await client.call('tasks.list', { rootSessionId: ROOT, limit: 10 }); expect(listed.result.nodes).toHaveLength(2); const child = listed.result.nodes.find((node: any) => node.summary.taskId === CHILD); const grandchild = listed.result.nodes.find((node: any) => node.summary.taskId === GRANDCHILD); expect(grandchild.parent.ref).toEqual(child.ref);
    const target = await client.call('tasks.resolveTranscript', { ref: grandchild.ref, lineageLimit: 1 });
    expect(target.result).toMatchObject({ target: { provider: 'claude', sessionId: ROOT, agentId: GRANDCHILD }, lineage: { nodes: [{ ref: child.ref }] } });
    const next = await client.call('tasks.resolveTranscript', { ref: grandchild.ref, lineageCursor: target.result.lineage.nextCursor });
    expect(next.result.lineage.nodes).toMatchObject([{ ref: grandchild.ref }]);
    expect((await client.call('tasks.resolveTranscript', { ref: grandchild.ref, lineageCursor: 'not-a-cursor' })).error?.code).toBe(-32011);
    expect((await client.call('tasks.resolveTranscript', { ref: { rootSessionId: 'wrong-root', taskKey: grandchild.ref.taskKey } })).error?.code).toBe(-32009);
    unlinkSync(join(dir, '.claude', 'projects', mangleProjectPath(CWD), ROOT, 'subagents', `agent-${GRANDCHILD}.jsonl`));
    expect((await client.call('tasks.resolveTranscript', { ref: grandchild.ref })).error?.code).toBe(-32009);
    expect((await client.call('tasks.get', { ref: {} })).error?.code).toBe(-32602); expect((await client.call('tasks.get', { ref: { rootSessionId: ROOT, taskKey: 'absent' } })).error?.code).toBe(-32009); expect((await client.call('tasks.list', { rootSessionId: ROOT, cursor: 'not-a-cursor' })).error?.code).toBe(-32011); expect((await client.call('tasks.list', { rootSessionId: 'missing-root' })).error?.code).toBe(-32000); expect((await client.call('tasks.stop', { ref: child.ref })).error?.code).toBe(-32012); await client.close();
  });
  it('keeps recursive nested controls read-only even with a legacy runner attached', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sessionplane-task-tree-rpc-')); dirs.push(dir); claudeFixture(dir);
    const { server, info } = await start(dir, true);
    const stopTaskCalls: string[] = []; const interruptCalls: string[] = []; const stopCalls: string[] = [];
    const permissionReplies: string[] = []; let runnerEvents: any;
    server.runnerFactory = ((events: any) => ({
      kind: 'legacy', status: 'idle',
      async start() { runnerEvents = events; events.onStatus('idle'); }, send() {}, async interrupt() { interruptCalls.push('interrupt'); }, async setPermissionMode() {},
      respondPermission(requestId: string) { permissionReplies.push(requestId); events.onPermissionResolved(requestId); return true; }, async stopTask(taskId: string) { stopTaskCalls.push(taskId); return true; },
      async stop() { stopCalls.push('stop'); },
    })) as never;
    const client = await connect(info.port, info.token);
    await client.call('sessions.resume', { sessionId: ROOT });
    const listed = await client.call('tasks.list', { rootSessionId: ROOT });
    const child = listed.result.nodes.find((node: any) => node.summary.taskId === CHILD);
    const grandchild = listed.result.nodes.find((node: any) => node.summary.taskId === GRANDCHILD);
    expect(child.control).toEqual({ canStop: false, canOpenTranscript: true, stopScope: 'unknown' });
    expect(grandchild.control).toEqual({ canStop: false, canOpenTranscript: true, stopScope: 'unknown' });
    // The recursive projection has neither a current execution id nor a
    // provider-owned nested stop scope. A caller cannot turn an old handle
    // into a cancellation request merely by supplying a new expected id.
    expect((await client.call('tasks.stop', { ref: child.ref, expectedExecutionId: 'replacement-execution' })).error?.code).toBe(-32013);
    // A ref is root-qualified, so a task observed under another root cannot
    // route through this root's attached runner.
    expect((await client.call('tasks.stop', { ref: { ...child.ref, rootSessionId: 'other-owner-root' } })).error?.code).toBe(-32009);
    expect((await client.call('tasks.stop', { ref: child.ref })).error?.code).toBe(-32012);
    expect((await client.call('tasks.stop', { ref: grandchild.ref })).error?.code).toBe(-32012);
    // A job identifier is not a TaskRef, so task stop cannot be repurposed as
    // a detached-job control path.
    expect((await client.call('tasks.stop', { jobId: 'detached-job' })).error?.code).toBe(-32602);
    expect(stopTaskCalls).toEqual([]);
    expect(interruptCalls).toEqual([]);
    expect(stopCalls).toEqual([]);
    runnerEvents.onPermissionRequest({ requestId: 'verified-request', toolName: 'Bash', input: {}, agentId: CHILD, task: { rootSessionId: 'forged', taskKey: 'forged' }, taskProvenance: 'verified' });
    await vi.waitFor(() => expect(client.notices.some(n => n.method === 'permission.request' && n.params.request.requestId === 'verified-request')).toBe(true));
    const verified = client.notices.find(n => n.method === 'permission.request' && n.params.request.requestId === 'verified-request')!.params.request;
    expect(verified).toMatchObject({ sessionId: ROOT, requestId: 'verified-request', task: child.ref, taskProvenance: 'verified' });
    await client.call('permissions.respond', { sessionId: ROOT, requestId: 'verified-request', behavior: 'allow' });
    expect(permissionReplies).toEqual(['verified-request']);
    await vi.waitFor(() => expect(client.notices.some(n => n.method === 'permission.resolved' && n.params.requestId === 'verified-request' && n.params.sessionId === ROOT)).toBe(true));
    runnerEvents.onPermissionRequest({ requestId: 'unresolved-request', toolName: 'Read', input: {}, agentId: 'unknown-agent' });
    await vi.waitFor(() => expect(client.notices.some(n => n.method === 'permission.request' && n.params.request.requestId === 'unresolved-request')).toBe(true));
    const unresolved = client.notices.find(n => n.method === 'permission.request' && n.params.request.requestId === 'unresolved-request')!.params.request;
    expect(unresolved).toMatchObject({ sessionId: ROOT, requestId: 'unresolved-request', taskProvenance: 'unresolved' });
    expect(unresolved).not.toHaveProperty('task');
    await client.call('permissions.respond', { sessionId: ROOT, requestId: 'unresolved-request', behavior: 'deny' });
    expect(permissionReplies).toEqual(['verified-request', 'unresolved-request']);
    const replay = await connect(info.port, info.token); await replay.call('sessions.subscribe', { sessionId: ROOT });
    expect(replay.notices.some(n => n.method === 'permission.request' && ['verified-request', 'unresolved-request'].includes(n.params.request.requestId))).toBe(false);
    await replay.close();
    await client.close();
  });
});

describe('task tree RPC Codex lifecycle', () => {
  it('uses only read/list metadata, publishes revisions, retains archives, and removes leaf/parent identities', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sessionplane-task-tree-rpc-')); dirs.push(dir); const codex = codexFixture(dir); const { server, info } = await start(dir, true, { codexCatalog: codex.catalog, taskCodexRequest: codex.request, taskRefreshMs: 60_000 }); const client = await connect(info.port, info.token);
    const first = await client.call('tasks.list', { rootSessionId: CODEX_ROOT }); const a = first.result.nodes.find((node: any) => node.summary.taskId === CODEX_A); const b = first.result.nodes.find((node: any) => node.summary.taskId === CODEX_B); expect(b.parent.ref).toEqual(a.ref); expect(a.control).toEqual({ canStop: false, canOpenTranscript: true, stopScope: 'unknown' }); expect(b.control).toEqual({ canStop: false, canOpenTranscript: true, stopScope: 'unknown' }); const target = await client.call('tasks.resolveTranscript', { ref: b.ref }); expect(target.result).toMatchObject({ target: { provider: 'codex', sessionId: CODEX_B, threadId: CODEX_B } }); expect(codex.calls.some(call => call.method === 'thread/read' && call.params.threadId === CODEX_B && call.params.includeTurns === false)).toBe(true);
    codex.setThreads([thread(CODEX_A, CODEX_ROOT, 'idle'), thread(CODEX_B, CODEX_A, 'active')]); await server.handleCodexTaskNotification('thread/statusChanged', { threadId: CODEX_A }); await vi.waitFor(() => expect(client.notices.find(n => n.method === 'tasks.updated' && n.params.node.summary.taskId === CODEX_A)).toBeTruthy()); const changed = client.notices.find(n => n.method === 'tasks.updated' && n.params.node.summary.taskId === CODEX_A)!; expect(changed.params.node.revision).toBe(changed.params.revision);
    // Parent completion and a rejected parent stop are not evidence that B
    // stopped; B stays independently provider-reported as active.
    expect((await client.call('tasks.stop', { ref: a.ref })).error?.code).toBe(-32012);
    expect(codex.calls.every(call => call.method === 'thread/read' || call.method === 'thread/list')).toBe(true);
    expect((await client.call('tasks.get', { ref: b.ref })).result.node.summary.state).toBe('running');
    await server.handleCodexTaskNotification('thread/archived', { threadId: CODEX_A }); expect((await client.call('tasks.get', { ref: a.ref })).result.node.summary.taskId).toBe(CODEX_A); expect((await client.call('tasks.get', { ref: b.ref })).result.node.summary.state).toBe('running');
    codex.setThreads([thread(CODEX_A, CODEX_ROOT, 'idle')]); await server.handleCodexTaskNotification('thread/deleted', { threadId: CODEX_B }); await vi.waitFor(() => expect(client.notices.some(n => n.method === 'tasks.removed' && n.params.ref.taskKey === b.ref.taskKey)).toBe(true)); expect((await client.call('tasks.get', { ref: b.ref })).error?.code).toBe(-32009);
    codex.setThreads([thread(CODEX_B, CODEX_A, 'active')]); await server.handleCodexTaskNotification('thread/statusChanged', { threadId: CODEX_B }); await server.handleCodexTaskNotification('thread/deleted', { threadId: CODEX_A }); await vi.waitFor(() => expect(client.notices.some(n => n.method === 'tasks.updated' && n.params.node.ref.taskKey === a.ref.taskKey)).toBe(true)); expect((await client.call('tasks.get', { ref: a.ref })).result.node.summary.state).toBe('closed'); expect((await client.call('tasks.get', { ref: b.ref })).result.node.parent).toBeDefined(); await client.close();
  });
  it('persists references across restart/reconnect and never scans a disconnected interested root', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sessionplane-task-tree-rpc-')); dirs.push(dir); const codex = codexFixture(dir); const one = await start(dir, true, { codexCatalog: codex.catalog, taskCodexRequest: codex.request, taskRefreshMs: 20 }); const firstClient = await connect(one.info.port, one.info.token); const first = await firstClient.call('tasks.list', { rootSessionId: CODEX_ROOT }); const a = first.result.nodes.find((node: any) => node.summary.taskId === CODEX_A); await firstClient.close(); await one.server.close(); servers.splice(servers.indexOf(one.server), 1);
    const two = await start(dir, true, { codexCatalog: codex.catalog, taskCodexRequest: codex.request, taskRefreshMs: 20 }); const reconnect = await connect(two.info.port, two.info.token); const beforeRefresh = await reconnect.call('tasks.get', { ref: a.ref }); expect(beforeRefresh.result.node.control.canStop).toBe(false); expect(beforeRefresh.result.node.observation).toBe('unknown'); expect((await reconnect.call('tasks.list', { rootSessionId: CODEX_ROOT })).result.nodes.find((node: any) => node.summary.taskId === CODEX_A).ref).toEqual(a.ref); const beforeClose = codex.calls.length; await reconnect.close(); await new Promise(resolve => setTimeout(resolve, 75)); expect(codex.calls.length).toBe(beforeClose);
  });
});
