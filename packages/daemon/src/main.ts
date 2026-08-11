// Daemon entry point. Writes connection info (port/token/pid) to
// ~/.vsagent/daemon.json for clients to discover, then serves until idle.
// Spawned detached by the extension so it survives editor quit.

import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';

import { daemonInfoPath, resolveEnv } from './env.js';
import { DaemonServer } from './server.js';

const IDLE_EXIT_MS = 4 * 60 * 60 * 1000;

async function main(): Promise<void> {
  const env = resolveEnv();
  await mkdir(env.vsagentDir, { recursive: true });

  const infoPath = daemonInfoPath(env);
  // Refuse to clobber a live daemon.
  try {
    const existing = JSON.parse(await readFile(infoPath, 'utf8')) as { pid?: number };
    if (typeof existing.pid === 'number' && isAlive(existing.pid)) {
      console.error(`daemon already running with pid ${existing.pid}; exiting`);
      process.exit(0);
    }
  } catch {
    // Missing or stale info file: proceed.
  }

  const server = new DaemonServer(env);
  const { port, token } = await server.listen();
  const info = {
    port,
    token,
    pid: process.pid,
    version: '0.0.1',
    startedAt: Date.now(),
  };
  await writeFile(infoPath, JSON.stringify(info, null, 2), { mode: 0o600 });
  console.error(`vsagent daemon listening on 127.0.0.1:${port} (pid ${process.pid})`);

  let lastActivity = Date.now();
  const timers: ReturnType<typeof setInterval>[] = [];

  const shutdown = async (reason: string): Promise<void> => {
    console.error(`vsagent daemon shutting down: ${reason}`);
    for (const timer of timers) clearInterval(timer);
    await server.close();
    try {
      await unlink(infoPath);
    } catch {
      // Already gone.
    }
    process.exit(0);
  };

  const idleCheck = setInterval(() => {
    if (Date.now() - lastActivity > IDLE_EXIT_MS) {
      void shutdown('idle timeout');
    }
  }, 60_000);
  idleCheck.unref();
  // Any accepted connection counts as activity.
  const activityPing = setInterval(() => {
    if (server.clientCount > 0) lastActivity = Date.now();
  }, 30_000);
  activityPing.unref();
  timers.push(idleCheck, activityPing);
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

main().catch((error) => {
  console.error('vsagent daemon failed to start:', error);
  process.exit(1);
});
