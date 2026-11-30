import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DETACHED_JOBS_DISABLED_VALUE, DETACHED_JOBS_ENV_VAR, DaemonServer } from '../src/server.js';

const servers: DaemonServer[] = [];
const dirs: string[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(servers.splice(0).map((server) => server.close()));
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Starts a daemon and returns the capabilities its daemon.status advertises. */
async function capabilitiesFor(options: ConstructorParameters<typeof DaemonServer>[2] = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sessionplane-detached-default-'));
  dirs.push(dir);
  const server = new DaemonServer({ claudeDir: join(dir, '.claude'), claudeStateFile: join(dir, '.claude.json'), stateDir: join(dir, '.sessionplane') }, undefined, options);
  servers.push(server);
  const info = await server.listen();
  const socket = new WebSocket(`ws://127.0.0.1:${info.port}/rpc?token=${info.token}`);
  await new Promise<void>((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  try {
    return await new Promise<any>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('timed out: daemon.status')), 5_000);
      socket.on('message', (data) => { const message = JSON.parse(String(data)); if (message.id === 1) { clearTimeout(timeout); resolve(message.result.capabilities); } });
      socket.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'daemon.status', params: {} }));
    });
  } finally {
    socket.close();
  }
}

describe('task-tree and detached-job service defaults', () => {
  it('enables both services and not periodic sampling when the variable is unset', async () => {
    vi.stubEnv(DETACHED_JOBS_ENV_VAR, undefined);
    const capabilities = await capabilitiesFor();
    expect(capabilities.taskTree).toMatchObject({ rpcVersion: 1, storeVersion: 1 });
    expect(capabilities.detachedJobs).toEqual({ rpcVersion: 1, storeVersion: 1 });
    expect(capabilities.detachedJobs.periodicSampling).not.toBe(true);
  });

  it('keeps both services on for any value other than the opt-out value', async () => {
    vi.stubEnv(DETACHED_JOBS_ENV_VAR, '1');
    const capabilities = await capabilitiesFor();
    expect(capabilities.taskTree).toBeDefined();
    expect(capabilities.detachedJobs).toBeDefined();
  });

  it('disables both services when the variable is the opt-out value', async () => {
    vi.stubEnv(DETACHED_JOBS_ENV_VAR, DETACHED_JOBS_DISABLED_VALUE);
    expect(DETACHED_JOBS_DISABLED_VALUE).toBe('0');
    expect(await capabilitiesFor()).toEqual({ modelShortlist: { rpcVersion: 1 } });
  });

  it('lets explicit options override the opt-out', async () => {
    vi.stubEnv(DETACHED_JOBS_ENV_VAR, DETACHED_JOBS_DISABLED_VALUE);
    const capabilities = await capabilitiesFor({ taskTreeEnabled: true, detachedJobsEnabled: true });
    expect(capabilities.taskTree).toBeDefined();
    expect(capabilities.detachedJobs).toBeDefined();
  });

  it('lets explicit options turn services off when the variable is unset', async () => {
    vi.stubEnv(DETACHED_JOBS_ENV_VAR, undefined);
    expect(await capabilitiesFor({ taskTreeEnabled: false, detachedJobsEnabled: false })).toEqual({ modelShortlist: { rpcVersion: 1 } });
  });
});
