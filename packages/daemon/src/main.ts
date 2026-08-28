// Daemon entry point. Writes connection info (port/token/pid) to
// ~/.vsagent/daemon.json for clients to discover, then serves until idle.
// Spawned detached by the extension so it survives editor quit.

import { mkdir, readFile, writeFile } from 'node:fs/promises';

import { BUILD_ID, DAEMON_VERSION } from './build-info.js';
import { daemonInfoPath, resolveEnv } from './env.js';
import { IdleGovernor } from './idle.js';
import { REGISTRATION_FILE_MODE, RegistrationWatchdog, removeRegistrationIfOwned } from './registration.js';
import { configureLog, describeError, log } from './log.js';
import { DaemonServer } from './server.js';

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

  // Only the daemon that wins the race opens the log. Two editor windows can
  // both find no live daemon and both spawn; the loser exits above, and had it
  // configured the log first it would have rotated away the lines the winner
  // was already writing.
  // The extension spawns us with stdio: 'ignore', so from here on a line that
  // only reaches stderr reaches nobody.
  configureLog(env);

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
  await writeFile(infoPath, JSON.stringify(info, null, 2), { mode: REGISTRATION_FILE_MODE });
  const banner = `vsagent daemon listening on 127.0.0.1:${port} (pid ${process.pid}, build ${BUILD_ID})`;
  log('info', banner);
  console.error(banner);

  const shutdown = async (reason: string): Promise<void> => {
    log('info', `vsagent daemon shutting down: ${reason}`);
    console.error(`vsagent daemon shutting down: ${reason}`);
    idle.stop();
    watchdog.stop();
    await server.close();
    // Only a registration recording this pid is removed. Unlinking blindly
    // here is what split editor windows across two daemons: an exiting orphan
    // deleted the live daemon's registration, and the next reconnecting
    // client found no file and spawned a third daemon.
    await removeRegistrationIfOwned(infoPath, process.pid);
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

  // Keeps daemon.json consistent with this daemon: rewrites it when it goes
  // missing or stale, and shuts this daemon down (once no turn is running)
  // when another live daemon owns it, so attached clients reconnect to the
  // registered daemon instead of splitting across two.
  const watchdog = new RegistrationWatchdog({
    infoPath,
    registration: info,
    hasRunningWork: () => server.hasRunningWork,
    onYield: (reason) => void shutdown(reason),
    log: (message) => {
      log('info', message);
      console.error(message);
    },
  });
  watchdog.start();

  server.onShutdownRequested = (reason) => void shutdown(reason);
  server.onRetireWhenIdle = () => idle.retireWhenIdle();
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  // A detached daemon dies silently otherwise. An uncaught exception is still
  // fatal, logged on the way out. An unhandled rejection is not: registering
  // this handler overrides Node's crash-by-default, deliberately, because one
  // stray rejection deep in a stream should not take down a daemon hosting
  // live sessions in other windows. The line in the log is how it gets found.
  process.on('uncaughtException', (error) => {
    log('error', `uncaught exception: ${describeError(error)}`);
    process.exit(1);
  });
  process.on('unhandledRejection', (reason) => {
    log('error', `unhandled rejection (daemon kept running): ${describeError(reason)}`);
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
