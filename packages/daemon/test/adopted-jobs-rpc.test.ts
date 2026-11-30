import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RpcErrorCodes } from '@sessionplane/protocol';
import { DaemonServer, type DaemonServerOptions } from '../src/server.js';

const homes: string[] = [];
const servers: DaemonServer[] = [];
const identity = { pid: 42, procStart: 'owned-fixture-start', verifiedAt: '2026-01-01T00:00:00.000Z' };

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

async function start(home: string, options: DaemonServerOptions = {}) {
  const server = new DaemonServer({ claudeDir: join(home, '.claude'), claudeStateFile: join(home, '.claude.json'), stateDir: join(home, '.sessionplane') }, undefined, {
    detachedJobsEnabled: true,
    supervisorScript: 'test-script',
    adoptedJobIdentity: async () => ({ kind: 'matched', identity }),
    adoptedJobPollMs: 50,
    ...options,
  });
  servers.push(server);
  return { server, info: await server.listen() };
}

async function connect(port: number, token: string) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc?token=${token}`);
  await new Promise<void>((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  const notices: any[] = []; const replies = new Map<number, (reply: any) => void>(); let id = 0;
  socket.on('message', (data) => { const message = JSON.parse(String(data)); if (message.method) notices.push(message); else replies.get(message.id)?.(message); });
  return {
    notices,
    async call(method: string, params: unknown = {}) { const requestId = ++id; socket.send(JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params })); return await new Promise<any>((resolve, reject) => { const timer = setTimeout(() => reject(new Error(`timed out: ${method}`)), 2_000); replies.set(requestId, (reply) => { clearTimeout(timer); replies.delete(requestId); resolve(reply); }); }); },
    close: () => socket.close(),
  };
}

function writeSession(home: string, sessionId: string, cwd: string) {
  const project = join(home, '.claude', 'projects', '-adopted-rpc'); mkdirSync(project, { recursive: true });
  writeFileSync(join(project, `${sessionId}.jsonl`), `${JSON.stringify({ type: 'user', uuid: 'user', parentUuid: null, sessionId, cwd, timestamp: new Date().toISOString(), message: { role: 'user', content: 'adopt' } })}\n`);
}

describe('adopted job RPC', () => {
  it('withholds detached-job capability when observed polling cannot initialize', async () => {
    const home = mkdtempSync(join(tmpdir(), 'sessionplane-adopted-rpc-')); homes.push(home);
    const { info } = await start(home, { adoptedJobPollMs: 49, taskTreeEnabled: false }); const client = await connect(info.port, info.token);
    expect((await client.call('daemon.status')).result.capabilities).toEqual({ modelShortlist: { rpcVersion: 1 } });
    expect((await client.call('jobs.adopt', { pid: 42 })).error.code).toBe(RpcErrorCodes.MethodNotFound);
    client.close();
  });

  it('projects an injected observed process through get/list, rejects stop, and relays lifecycle updates', async () => {
    const home = mkdtempSync(join(tmpdir(), 'sessionplane-adopted-rpc-')); homes.push(home);
    const { info } = await start(home); const client = await connect(info.port, info.token);
    const adopted = await client.call('jobs.adopt', { pid: 42, procStart: identity.procStart, label: 'fixture process' });
    expect(adopted.result.job).toMatchObject({ kind: 'adopted-process', ownership: 'observed', process: identity, control: { canStop: false }, output: { startCursor: 'g0:0', endCursor: 'g0:0' } });
    expect((await client.call('jobs.get', { jobId: adopted.result.job.jobId })).result.job).toMatchObject({ jobId: adopted.result.job.jobId, control: { canStop: false } });
    expect((await client.call('jobs.list', { includeTerminal: true })).result.jobs).toEqual([expect.objectContaining({ jobId: adopted.result.job.jobId, ownership: 'observed' })]);
    expect((await client.call('jobs.stop', { jobId: adopted.result.job.jobId, force: true })).error.code).toBe(RpcErrorCodes.JobNotControllable);
    await vi.waitFor(() => expect(client.notices.some((notice) => notice.method === 'job.updated' && notice.params.job.jobId === adopted.result.job.jobId)).toBe(true));
    client.close();
  });

  it('derives an adopted log root only from verified session provenance and rejects an unrooted log', async () => {
    const home = mkdtempSync(join(tmpdir(), 'sessionplane-adopted-rpc-')); homes.push(home); const logs = join(home, 'approved-cwd'); mkdirSync(logs);
    const log = join(logs, 'fixture.log'); writeFileSync(log, 'before\n'); const sessionId = '11111111-2222-3333-4444-555555555555'; writeSession(home, sessionId, logs);
    const { info } = await start(home); const client = await connect(info.port, info.token);
    expect((await client.call('jobs.adopt', { pid: 42, logPath: log })).error.code).toBe(RpcErrorCodes.JobOutputUnavailable);
    const adopted = await client.call('jobs.adopt', { pid: 42, logPath: log, provenance: { sessionId } });
    expect(adopted.result.job.provenance).toMatchObject({ createdBy: 'user', sessionId });
    writeFileSync(log, 'after\n', { flag: 'a' });
    await vi.waitFor(async () => expect((await client.call('jobs.readOutput', { jobId: adopted.result.job.jobId })).result.chunks.map((chunk: any) => chunk.text).join('')).toContain('after'));
    client.close();
  });
});
