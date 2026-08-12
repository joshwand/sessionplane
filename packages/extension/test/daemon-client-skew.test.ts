// Build-skew detection in DaemonClient, against a stub daemon that serves
// /healthz and accepts the WS upgrade but answers nothing else.

import { createServer, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocketServer, type WebSocket } from 'ws';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RpcErrorCodes } from '@vsagent/protocol';

import { DaemonClient, DaemonRpcError, type VersionSkew } from '../src/daemon-client.js';

const BUNDLED_BUILD_ID = 'abc1234.1700000000000';
const RUNNING_BUILD_ID = 'def5678.1600000000000';
/** Matches DEV_DAEMON_BUILD_ID in daemon-client.ts / DEV_BUILD_ID in the daemon package. */
const DEV_BUILD_ID = 'dev';

let root: string;
let http: Server;
let wss: WebSocketServer;
let port: number;
let clients: DaemonClient[] = [];
let accepted: WebSocket[] = [];
/** Per-method canned RPC replies the stub daemon answers with; set per-test. */
let rpcResponses: Record<string, { result?: unknown; error?: { code: number; message: string } }>;

/** Lays down a daemon.json describing the stub daemon, with the given stamp. */
function writeDaemonInfo(buildId?: string): void {
  const info: Record<string, unknown> = { port, token: 'test-token', pid: process.pid };
  if (buildId !== undefined) info['buildId'] = buildId;
  writeFileSync(join(root, '.vsagent', 'daemon.json'), JSON.stringify(info));
}

async function connectAndCollectSkew(): Promise<VersionSkew[]> {
  const skews: VersionSkew[] = [];
  const client = new DaemonClient({
    daemonScriptPath: join(root, 'bundle', 'daemon.mjs'),
    vsagentDir: join(root, '.vsagent'),
    onVersionSkew: (skew) => skews.push(skew),
  });
  clients.push(client);
  await client.connect();
  return skews;
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'vsagent-skew-'));
  mkdirSync(join(root, '.vsagent'), { recursive: true });
  mkdirSync(join(root, 'bundle'), { recursive: true });
  writeFileSync(join(root, 'bundle', 'daemon.mjs'), '');
  writeFileSync(
    join(root, 'bundle', 'daemon-build.json'),
    JSON.stringify({ buildId: BUNDLED_BUILD_ID, gitSha: 'abc1234', builtAt: 1700000000000 }),
  );

  http = createServer((req, res) => {
    if (req.url === '/healthz') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  rpcResponses = {};
  wss = new WebSocketServer({ noServer: true });
  http.on('upgrade', (req, socket, head) => {
    wss.handleUpgrade(req, socket, head, (ws) => {
      accepted.push(ws);
      // Generic JSON-RPC responder: replies for a method come from
      // rpcResponses when set, otherwise MethodNotFound like a real daemon
      // that predates the method.
      ws.on('message', (data) => {
        let request: { id?: number; method?: string };
        try {
          request = JSON.parse(String(data));
        } catch {
          return;
        }
        if (request.id === undefined || typeof request.method !== 'string') return;
        const configured = rpcResponses[request.method];
        const reply =
          configured ??
          {
            error: {
              code: RpcErrorCodes.MethodNotFound,
              message: `unknown method ${request.method}`,
            },
          };
        ws.send(JSON.stringify({ jsonrpc: '2.0', id: request.id, ...reply }));
      });
    });
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  const address = http.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  port = address.port;
});

afterEach(async () => {
  for (const client of clients) client.dispose();
  clients = [];
  for (const ws of accepted) ws.terminate();
  accepted = [];
  wss.close();
  await new Promise<void>((resolve) => http.close(() => resolve()));
  rmSync(root, { recursive: true, force: true });
});

describe('DaemonClient build-skew detection', () => {
  it('stays quiet when the running build matches the bundle', async () => {
    writeDaemonInfo(BUNDLED_BUILD_ID);
    expect(await connectAndCollectSkew()).toEqual([]);
  });

  it('reports skew when the running build differs', async () => {
    writeDaemonInfo(RUNNING_BUILD_ID);
    const skews = await connectAndCollectSkew();
    expect(skews).toHaveLength(1);
    expect(skews[0]?.runningBuildId).toBe(RUNNING_BUILD_ID);
    expect(skews[0]?.expectedBuildId).toBe(BUNDLED_BUILD_ID);
    expect(skews[0]?.pid).toBe(process.pid);
  });

  it('treats a daemon with no stamp at all as skewed', async () => {
    writeDaemonInfo();
    const skews = await connectAndCollectSkew();
    expect(skews).toHaveLength(1);
    expect(skews[0]?.runningBuildId).toBeUndefined();
  });

  it('reports a given running build only once', async () => {
    writeDaemonInfo(RUNNING_BUILD_ID);
    const skews: VersionSkew[] = [];
    const client = new DaemonClient({
      daemonScriptPath: join(root, 'bundle', 'daemon.mjs'),
      vsagentDir: join(root, '.vsagent'),
      onVersionSkew: (skew) => skews.push(skew),
    });
    clients.push(client);
    await client.connect();
    await client.connect();
    expect(skews).toHaveLength(1);
  });

  it('stays quiet with no sidecar to compare against', async () => {
    rmSync(join(root, 'bundle', 'daemon-build.json'));
    writeDaemonInfo(RUNNING_BUILD_ID);
    expect(await connectAndCollectSkew()).toEqual([]);
  });

  it('stays quiet when the running daemon is the unbundled dev build', async () => {
    // A developer running `node dist/main.js` unbundled opted into that
    // daemon on purpose; it should never trigger the skew nag even though its
    // buildId differs from the bundle this client would spawn.
    writeDaemonInfo(DEV_BUILD_ID);
    expect(await connectAndCollectSkew()).toEqual([]);
  });
});

describe('DaemonClient restartDaemon SIGTERM fallback', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('falls back to SIGTERM only when the daemon predates daemon.shutdown (MethodNotFound)', async () => {
    writeDaemonInfo(BUNDLED_BUILD_ID);
    // rpcResponses has no entry for 'daemon.shutdown', so the stub answers
    // MethodNotFound, exactly like a real daemon that predates the RPC.
    const killSpy = vi.spyOn(process, 'kill').mockImplementation((_pid, signal) => {
      if (signal === 0) throw new Error('ESRCH: no such process');
      return true;
    });
    const client = new DaemonClient({
      daemonScriptPath: join(root, 'bundle', 'daemon.mjs'),
      vsagentDir: join(root, '.vsagent'),
    });
    clients.push(client);
    await client.connect();

    await client.restartDaemon();

    expect(killSpy).toHaveBeenCalledWith(process.pid, 'SIGTERM');
  });

  it('rethrows other RPC errors without sending SIGTERM', async () => {
    writeDaemonInfo(BUNDLED_BUILD_ID);
    // Stands in for any failure that says nothing about the RPC being
    // missing (an rpc timeout looks the same from restartDaemon's point of
    // view: neither DaemonBusy nor MethodNotFound).
    rpcResponses['daemon.shutdown'] = {
      error: { code: RpcErrorCodes.InternalError, message: 'boom' },
    };
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true);
    const client = new DaemonClient({
      daemonScriptPath: join(root, 'bundle', 'daemon.mjs'),
      vsagentDir: join(root, '.vsagent'),
    });
    clients.push(client);
    await client.connect();

    await expect(client.restartDaemon()).rejects.toMatchObject(
      new DaemonRpcError(RpcErrorCodes.InternalError, 'boom'),
    );
    expect(killSpy).not.toHaveBeenCalledWith(expect.anything(), 'SIGTERM');
    // The client is left connected: restartDaemon only sets `closed` on a
    // path that actually tore something down.
    expect(client.connected).toBe(true);
  });
});
