// Daemon entry point. Writes connection info (port/token/pid) to
// ~/.sessionplane/daemon.json for clients to discover, then serves until idle.
// Spawned detached by the extension so it survives editor quit.

import { mkdir, readFile } from 'node:fs/promises';

import { BUILD_ID, DAEMON_VERSION } from './build-info.js';
import { daemonInfoPath, resolveEnv } from './env.js';
import { IdleGovernor } from './idle.js';
import { acquireDaemonStartupLock, RegistrationWatchdog, removeRegistrationIfOwned, writeRegistration } from './registration.js';
import { configureLog, describeError, log } from './log.js';
import { DaemonServer } from './server.js';
import { migrateLegacyState, STATE_MIGRATION_REFUSAL_MARKER } from './state-migration.js';

async function main(): Promise<void> {
  // Before the state dir is created or locked: moves a legacy ~/.vsagent aside to ~/.sessionplane.
  const migration = await migrateLegacyState();
  if (migration.outcome === 'refused') {
    // The extension reads this line from the daemon's stderr and shows it to the user.
    console.error(`${STATE_MIGRATION_REFUSAL_MARKER}${migration.message}`);
    process.exit(1);
  }
  const env = resolveEnv();
  await mkdir(env.stateDir, { recursive: true });

  const infoPath = daemonInfoPath(env);
  // Refuse to clobber a live daemon. A PID by itself is not enough: it may
  // have been recycled for an unrelated process after a daemon crash.
  if (await registeredDaemonIsLive(infoPath)) {
    console.error('daemon already running; exiting');
    return;
  }

  // daemon.json is only a discovery record, so its read-then-write sequence
  // cannot elect an owner. The lock is a prepared nonempty directory renamed
  // atomically into place and remains held until this daemon has stopped
  // serving and removed its registration. Older daemon bundles predate this
  // lock and cannot be made mutually exclusive after the fact.
  const startupLock = await acquireDaemonStartupLock(infoPath);
  if (startupLock === undefined) {
    console.error('another daemon startup owns this SESSIONPLANE_HOME; exiting');
    return;
  }
  // A pre-lock read cannot see an older bundle that begins publishing at the
  // same instant. The older bundle does not participate in daemon.lock, so
  // check once more before listening and leave its live registration intact.
  if (await registeredDaemonIsLive(infoPath)) {
    await startupLock.release();
    console.error('a legacy daemon registered while startup lock was acquired; exiting');
    return;
  }

  // Only the daemon that wins the race opens the log. Two editor windows can
  // both find no live daemon and both spawn; the loser exits above, and had it
  // configured the log first it would have rotated away the lines the winner
  // was already writing.
  // The extension pipes our stderr and drains it without logging it, so from
  // here on a line that only reaches stderr reaches nobody.
  configureLog(env);

  let server: DaemonServer | undefined;
  let info: { port: number; token: string; pid: number; version: string; buildId: string; startedAt: number };
  try {
    server = new DaemonServer(env);
    const { port, token } = await server.listen();
    info = {
      port,
      token,
      pid: process.pid,
      version: DAEMON_VERSION,
      buildId: BUILD_ID,
      startedAt: server.startedAt,
    };
    await writeRegistration(infoPath, info);
  } catch (error) {
    await server?.close();
    await startupLock.release();
    throw error;
  }
  const liveServer = server;
  const banner = `SessionPlane daemon listening on 127.0.0.1:${info.port} (pid ${process.pid}, build ${BUILD_ID})`;
  log('info', banner);
  console.error(banner);

  let idle: IdleGovernor | undefined;
  let watchdog: RegistrationWatchdog | undefined;
  let shutdownPromise: Promise<void> | undefined;
  const shutdown = (reason: string): Promise<void> => shutdownPromise ??= (async () => {
    log('info', `SessionPlane daemon shutting down: ${reason}`);
    console.error(`SessionPlane daemon shutting down: ${reason}`);
    idle?.stop();
    await watchdog?.stopAndWait();
    await liveServer.close();
    // Only a registration recording this pid is removed. Unlinking blindly
    // here is what split editor windows across two daemons: an exiting orphan
    // deleted the live daemon's registration, and the next reconnecting
    // client found no file and spawned a third daemon.
    await removeRegistrationIfOwned(infoPath, process.pid);
    await startupLock.release();
    process.exit(0);
  })();

  // Exit only once no client is attached and no runner holds a live turn, so a
  // background turn started before the editor quit runs to completion.
  idle = new IdleGovernor({
    getWorkState: () => ({
      hasClients: liveServer.clientCount > 0,
      hasRunningWork: liveServer.hasRunningWork,
      hasNeedsInput: liveServer.hasNeedsInput,
    }),
    onExit: () => void shutdown('idle timeout'),
  });
  idle.start();

  // Keeps daemon.json consistent with this daemon: rewrites it when it goes
  // missing or stale, and shuts this daemon down (once no turn is running)
  // when another live daemon owns it, so attached clients reconnect to the
  // registered daemon instead of splitting across two.
  watchdog = new RegistrationWatchdog({
    infoPath,
    registration: info,
    hasRunningWork: () => liveServer.hasRunningWork,
    hasNeedsInput: () => liveServer.hasNeedsInput,
    canPublish: () => startupLock.isHeld(),
    onYield: (reason) => void shutdown(reason),
    log: (message) => {
      log('info', message);
      console.error(message);
    },
  });
  watchdog.start();

  liveServer.onShutdownRequested = (reason) => void shutdown(reason);
  liveServer.onRetireWhenIdle = () => idle?.retireWhenIdle();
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

async function registeredDaemonIsLive(infoPath: string): Promise<boolean> {
  try {
    const info = JSON.parse(await readFile(infoPath, 'utf8')) as { pid?: number; port?: number };
    if (typeof info.pid !== 'number' || typeof info.port !== 'number' || !isAlive(info.pid)) return false;
    const response = await fetch(`http://127.0.0.1:${info.port}/healthz`, {
      signal: AbortSignal.timeout(1_500),
    });
    return response.ok;
  } catch {
    return false;
  }
}

main().catch((error) => {
  log('error', `SessionPlane daemon failed to start: ${describeError(error)}`);
  console.error('SessionPlane daemon failed to start:', error);
  process.exit(1);
});
