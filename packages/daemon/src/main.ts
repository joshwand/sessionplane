// Daemon entry point. Writes connection info (port/token/pid) to
// ~/.vsagent/daemon.json for clients to discover, then serves until idle.
// Spawned detached by the extension so it survives editor quit.

import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';

import { BUILD_ID, DAEMON_VERSION } from './build-info.js';
import { daemonInfoPath, resolveEnv } from './env.js';
import { IdleGovernor } from './idle.js';
import { configureLog, describeError, log } from './log.js';
import { DaemonServer } from './server.js';

async function main(): Promise<void> {
  const env = resolveEnv();
  await mkdir(env.vsagentDir, { recursive: true });
  // Configured before anything else can fail: the extension spawns us with
  // stdio: 'ignore', so a line that only reaches stderr reaches nobody.
  configureLog(env);

  const infoPath = daemonInfoPath(env);
  // Refuse to clobber a live daemon.
  try {
    const existing = JSON.parse(await readFile(infoPath, 'utf8')) as { pid?: number };
    if (typeof existing.pid === 'number' && isAlive(existing.pid)) {
      log('info', `daemon already running with pid ${existing.pid}; exiting`);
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
    version: DAEMON_VERSION,
    buildId: BUILD_ID,
    startedAt: server.startedAt,
  };
  await writeFile(infoPath, JSON.stringify(info, null, 2), { mode: 0o600 });
  const banner = `vsagent daemon listening on 127.0.0.1:${port} (pid ${process.pid}, build ${BUILD_ID})`;
  log('info', banner);
  console.error(banner);

  const shutdown = async (reason: string): Promise<void> => {
    log('info', `vsagent daemon shutting down: ${reason}`);
    console.error(`vsagent daemon shutting down: ${reason}`);
    idle.stop();
    await server.close();
    try {
      await unlink(infoPath);
    } catch {
      // Already gone.
    }
    process.exit(0);
  };

  // Exit only once no client is attached and no runner holds a live turn, so a
  // background turn started before the editor quit runs to completion.
  const idle = new IdleGovernor({
    getWorkState: () => ({
      hasClients: server.clientCount > 0,
      hasRunningWork: server.hasRunningWork,
      hasNeedsInput: server.hasNeedsInput,
    }),
    onExit: () => void shutdown('idle timeout'),
  });
  idle.start();

  server.onShutdownRequested = (reason) => void shutdown(reason);
  server.onRetireWhenIdle = () => idle.retireWhenIdle();
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  // A detached daemon dies silently otherwise. These handlers only record
  // what happened; the process still ends the way it would have.
  process.on('uncaughtException', (error) => {
    log('error', `uncaught exception: ${describeError(error)}`);
    process.exit(1);
  });
  process.on('unhandledRejection', (reason) => {
    log('error', `unhandled rejection: ${describeError(reason)}`);
  });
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
  log('error', `vsagent daemon failed to start: ${describeError(error)}`);
  console.error('vsagent daemon failed to start:', error);
  process.exit(1);
});
