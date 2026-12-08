// Spawn-or-connect daemon client. Discovers a running daemon via
// ~/.sessionplane/daemon.json (pid-validated), spawns the bundled daemon detached
// when absent, and maintains a WS JSON-RPC connection with reconnect backoff.

import { spawn } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

import { WebSocket } from 'ws';

import { RpcErrorCodes } from '@sessionplane/protocol';
import type { EventMap, EventName, RpcMethod, RpcRequestMap } from '@sessionplane/protocol';
import { withLoginShellPath } from './login-shell-path.js';

const CONNECT_TIMEOUT_MS = 5_000;
/** Base wait for a freshly spawned daemon to publish daemon.json and answer /healthz. */
const SPAWN_WAIT_MS = 15_000;
/**
 * Upper bound on a spawn wait that is extended because daemon.lock has a live
 * owner (a daemon, ours or another window's, that is still starting up).
 */
const SPAWN_WAIT_MAX_MS = 60_000;
/** Rejection text for a connect attempt abandoned because the client was disposed. */
const CLIENT_DISPOSED_MESSAGE = 'client disposed';
/** Total time initial-connect retries may fail before onConnectStalled fires. */
const CONNECT_STALL_MS = 45_000;
/** Startup-election directory and owner-file naming, matching packages/daemon/src/registration.ts. */
const DAEMON_LOCK_DIRECTORY = 'daemon.lock';
const LOCK_OWNER_PREFIX = 'owner-';
const LOCK_OWNER_SUFFIX = '.json';
const RECONNECT_BASE_MS = 500;
const RECONNECT_MAX_MS = 15_000;
const RPC_TIMEOUT_MS = 30_000;
/** How long restartDaemon waits for the old process to release daemon.json. */
const SHUTDOWN_WAIT_MS = 5_000;
/** Prefix of the stderr line a daemon writes when the state migration refuses; mirrors STATE_MIGRATION_REFUSAL_MARKER in the daemon. */
const STATE_MIGRATION_REFUSAL_MARKER = 'SESSIONPLANE_STATE_MIGRATION_REFUSED: ';
/** Cap on stderr text kept while looking for a refusal line. */
const STDERR_CAPTURE_MAX_CHARS = 16_384;

/** Poll interval while waiting for spawn or shutdown to take effect. */
const POLL_INTERVAL_MS = 200;
/** Build stamp written next to the daemon bundle by the daemon's esbuild step. */
const BUILD_SIDECAR_FILENAME = 'daemon-build.json';
/** Stands in for the buildId of a daemon built before stamping existed. */
const PRE_STAMP_BUILD_KEY = 'unstamped';
/**
 * buildId a daemon reports when it runs from tsc output (unbundled dev
 * layout) rather than a stamped esbuild bundle; matches DEV_BUILD_ID in
 * packages/daemon/src/build-info.ts. A developer running that daemon chose
 * it deliberately, so it never counts as skew.
 */
const DEV_DAEMON_BUILD_ID = 'dev';
/**
 * Bound on how many times restartDaemon will shut down a daemon that a
 * respawn race handed it in place of this bundle. Each attempt is a full
 * shutdown-wait-reconnect cycle, so this also bounds how long a restart can
 * take when another window keeps winning the race.
 */
const RESTART_BUILD_ATTEMPTS = 3;

/** Human-readable text for a caught value. */
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Extracts the build timestamp (ms since epoch) from a `${gitSha}.${builtAt}`
 * stamp (see packages/daemon/esbuild.mjs). Undefined for anything that isn't
 * in that shape, e.g. the unstamped or dev sentinels.
 */
function buildTimestamp(buildId: string | undefined): number | undefined {
  if (buildId === undefined) return undefined;
  const dot = buildId.lastIndexOf('.');
  if (dot === -1) return undefined;
  const ms = Number(buildId.slice(dot + 1));
  return Number.isFinite(ms) ? ms : undefined;
}

/**
 * True only when `candidate` carries a build timestamp strictly newer than
 * `reference`'s. An unparseable or missing candidate timestamp (unstamped
 * daemon, dev sentinel) never counts as newer, so callers only ever discard a
 * build they can prove is older.
 */
function isNewerBuild(candidate: string | undefined, reference: string): boolean {
  const candidateMs = buildTimestamp(candidate);
  if (candidateMs === undefined) return false;
  const referenceMs = buildTimestamp(reference);
  if (referenceMs === undefined) return true;
  return candidateMs > referenceMs;
}

interface DaemonInfo {
  port: number;
  token: string;
  pid: number;
  version?: string;
  /** Absent on daemons built before build stamping; treated as stale. */
  buildId?: string;
}

/** Contents of the sidecar next to the daemon bundle this client would spawn. */
interface DaemonBuildStamp {
  buildId: string;
}

export interface VersionSkew {
  /** Stamp the running daemon reports; undefined for a pre-stamp daemon. */
  runningBuildId: string | undefined;
  /** Stamp of the bundle this client would spawn. */
  expectedBuildId: string;
  pid: number;
}

/** `seq` is present on every notification envelope, before event-specific routing. */
type EventListener = <E extends EventName>(method: E, params: EventMap[E] & { seq: number }) => void;

export interface DaemonClientOptions {
  /** Absolute path to the bundled daemon.js to spawn when none is running. */
  daemonScriptPath: string;
  stateDir?: string;
  onStateChange?: (state: 'connected' | 'connecting' | 'disconnected') => void;
  onEvent?: EventListener;
  /** Called before routing an event when the connection-wide notification stream skipped. */
  onSequenceGap?: () => void;
  /**
   * Called after connecting to a daemon whose build differs from the bundle
   * this client would spawn. Reported once per distinct running build so a
   * reconnect loop cannot spam the user.
   */
  onVersionSkew?: (skew: VersionSkew) => void;
  /**
   * Called once when connectWithRetry has failed continuously for
   * `connectStallMs`. Retrying continues afterwards.
   */
  onConnectStalled?: (error: unknown) => void;
  /**
   * Called when a spawned daemon refuses to start and says why on stderr (the
   * one-time state migration refusing while an old daemon is still running).
   * Reported once per distinct message; retrying continues.
   */
  onStartRefused?: (message: string) => void;
  /** Extra environment variables for a spawned daemon, read at each spawn. */
  spawnEnv?: () => Record<string, string>;
  /** Base spawn wait; defaults to SPAWN_WAIT_MS. */
  spawnWaitMs?: number;
  /** Cap on a lock-extended spawn wait; defaults to SPAWN_WAIT_MAX_MS. */
  spawnWaitMaxMs?: number;
  /** Continuous initial-connect failure before onConnectStalled; defaults to CONNECT_STALL_MS. */
  connectStallMs?: number;
  /** First retry delay; defaults to RECONNECT_BASE_MS. */
  reconnectBaseMs?: number;
  log?: (message: string) => void;
}

/** Makes Node trust the operating system certificate store in addition to its bundled roots. */
export const USE_SYSTEM_CA_ENV = 'NODE_USE_SYSTEM_CA';
const USE_SYSTEM_CA_ON = '1';

/**
 * Base environment for the spawned daemon: the host env with debugger hooks
 * removed and Electron's Node mode on. NODE_USE_SYSTEM_CA defaults to on so
 * HTTPS works behind TLS inspection; a value already set by the host,
 * including 0, is kept.
 */
export function buildDaemonBaseEnv(host: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...host, ELECTRON_RUN_AS_NODE: '1' };
  delete env['NODE_OPTIONS'];
  delete env['VSCODE_INSPECTOR_OPTIONS'];
  if (env[USE_SYSTEM_CA_ENV] === undefined) env[USE_SYSTEM_CA_ENV] = USE_SYSTEM_CA_ON;
  return env;
}

export class DaemonClient {
  private socket: WebSocket | undefined;
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private reconnectDelay: number;
  /** Start of the current run of failed connectWithRetry attempts. */
  private connectFailingSince: number | undefined;
  private stallReported = false;
  /** When this client last spawned a daemon, so retries do not respawn mid-startup. */
  private lastSpawnAt: number | undefined;
  private closed = false;
  /** Pending backoff retry; at most one, cleared on connect, open and dispose. */
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  /** The connect attempt currently running, shared by concurrent callers. */
  private connectInFlight: Promise<void> | undefined;
  /**
   * Set when a wait with no published daemon ran out. daemon.lock may then be
   * a stale leftover (crash, recycled pid), so it stops suppressing spawns:
   * a spawned daemon either reclaims a stale lock or exits as a losing contender.
   */
  private lockWaitExhausted = false;
  /** Reason the most recently spawned daemon gave for refusing to start, read from its stderr. */
  private startRefusal: string | undefined;
  private reportedRefusal: string | undefined;
  private readonly stateDir: string;
  /** Cached sidecar stamp; the bundle on disk cannot change while we run. */
  private expectedBuildId: string | undefined | null = null;
  /** Running build already reported as skewed, so reconnects stay quiet. */
  private reportedSkewFor: string | undefined;
  /** Reset for every socket: notification sequences are connection-local. */
  private lastEventSeq: number | undefined;

  constructor(private readonly options: DaemonClientOptions) {
    this.stateDir = options.stateDir ?? join(homedir(), '.sessionplane');
    this.reconnectDelay = options.reconnectBaseMs ?? RECONNECT_BASE_MS;
  }

  /**
   * Initial connect that never gives up: a failed attempt enters the same
   * backoff loop as a dropped socket, until connected or disposed. After
   * `connectStallMs` of continuous failure onConnectStalled fires once.
   */
  async connectWithRetry(): Promise<void> {
    this.connectFailingSince = undefined;
    this.stallReported = false;
    try {
      await this.connect();
    } catch (error) {
      if (this.closed) return;
      this.noteConnectFailure(error);
      this.scheduleReconnect();
    }
  }

  private noteConnectFailure(error: unknown): void {
    this.log(`connect failed: ${errorText(error)}`);
    const now = Date.now();
    this.connectFailingSince ??= now;
    const stallMs = this.options.connectStallMs ?? CONNECT_STALL_MS;
    if (!this.stallReported && now - this.connectFailingSince >= stallMs) {
      this.stallReported = true;
      this.options.onConnectStalled?.(error);
    }
  }

  private log(message: string): void {
    this.options.log?.(message);
  }

  connect(): Promise<void> {
    this.clearRetryTimer();
    this.connectInFlight ??= this.connectOnce().finally(() => {
      this.connectInFlight = undefined;
    });
    return this.connectInFlight;
  }

  private clearRetryTimer(): void {
    if (this.retryTimer === undefined) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
  }

  private async connectOnce(): Promise<void> {
    this.closed = false;
    this.startRefusal = undefined;
    // Re-entry (a manual reconnect, or a restart) must not leave the previous
    // socket open: the daemon would keep counting it as an attached client.
    this.dropSocket();
    this.options.onStateChange?.('connecting');
    let info = await this.readInfo();
    if (info === undefined || !(await this.probe(info))) {
      if (this.closed) throw new Error(CLIENT_DISPOSED_MESSAGE);
      if (await this.startupInProgress()) {
        this.log('daemon startup in progress (daemon.lock held); waiting');
      } else {
        this.log('no live daemon found; spawning');
        await this.spawnDaemon();
      }
      info = await this.waitForInfo();
      if (info === undefined && this.startRefusal !== undefined) {
        const message = this.startRefusal;
        if (this.reportedRefusal !== message) {
          this.reportedRefusal = message;
          this.options.onStartRefused?.(message);
        }
        throw new Error(message);
      }
      if (info === undefined) {
        this.lockWaitExhausted = true;
        // A daemon that outlasted the wait gets one more base wait before a retry respawns.
        if (this.lastSpawnAt !== undefined) this.lastSpawnAt = Date.now();
      }
    }
    if (this.closed) throw new Error(CLIENT_DISPOSED_MESSAGE);
    if (info === undefined) throw new Error('SessionPlane daemon did not start');
    await this.open(info);
    await this.checkVersionSkew(info);
  }

  /**
   * Compares the running daemon's stamp with the bundle this client would
   * spawn. A daemon that predates stamping reports no buildId at all, which is
   * by definition an older build. Connection is never blocked: an old daemon
   * still serves most methods, and newer calls degrade via MethodNotFound.
   */
  private async checkVersionSkew(info: DaemonInfo): Promise<void> {
    const expected = await this.readExpectedBuildId();
    if (expected === undefined) return;
    if (info.buildId === expected) return;
    // An unbundled dev daemon was started deliberately (e.g. `tsc && node
    // dist/main.js`); nagging its own developer about it is just noise.
    if (info.buildId === DEV_DAEMON_BUILD_ID) return;
    const key = info.buildId ?? PRE_STAMP_BUILD_KEY;
    if (this.reportedSkewFor === key) return;
    this.reportedSkewFor = key;
    this.log(`daemon build skew: running ${info.buildId ?? 'unstamped'}, bundled ${expected}`);
    this.options.onVersionSkew?.({
      runningBuildId: info.buildId,
      expectedBuildId: expected,
      pid: info.pid,
    });
  }

  private async readExpectedBuildId(): Promise<string | undefined> {
    if (this.expectedBuildId !== null) return this.expectedBuildId;
    const sidecar = join(dirname(this.options.daemonScriptPath), BUILD_SIDECAR_FILENAME);
    try {
      const stamp = JSON.parse(await readFile(sidecar, 'utf8')) as DaemonBuildStamp;
      this.expectedBuildId = typeof stamp.buildId === 'string' ? stamp.buildId : undefined;
    } catch {
      // No sidecar (unbundled dev layout): nothing to compare against.
      this.expectedBuildId = undefined;
    }
    return this.expectedBuildId;
  }

  /**
   * Stops the running daemon and reconnects, which spawns the current bundle.
   * `force` overrides the daemon's refusal to exit mid-turn. Daemons without
   * the shutdown RPC are stopped with SIGTERM, which their signal handler turns
   * into the same clean teardown. If another window's older extension wins the
   * respawn race and reconnect() adopts its daemon instead, that daemon is
   * shut down too (ensureLatestBuild), up to a bounded number of attempts.
   *
   * If the daemon already running is newer than this bundle, nothing is shut
   * down at all: this is the same scenario that caused TASK-104 in the first
   * place, where a window running an older extension would otherwise kill a
   * newer daemon and respawn its own stale bundle in its place. The caller's
   * own extension is the outdated one here, so the fix is to reload it, not
   * to downgrade the daemon.
   */
  async restartDaemon(force = false): Promise<void> {
    const info = await this.readInfo();
    if (info !== undefined) {
      const expected = await this.readExpectedBuildId();
      if (expected !== undefined && isNewerBuild(info.buildId, expected)) {
        throw new Error(
          `SessionPlane daemon is running a newer build (${info.buildId}) than this window's ` +
            `SessionPlane extension (${expected}). Reload this window to pick up the newer ` +
            'extension before restarting.',
        );
      }
    }
    await this.shutdownAndWait(info, force);
    this.reportedSkewFor = undefined;
    await this.connect();
    await this.ensureLatestBuild(force);
  }

  /**
   * Shuts down the daemon described by `info` (RPC, falling back to SIGTERM
   * for pre-RPC daemons) and waits for its pid to exit. `info === undefined`
   * means daemon.json named no daemon at all, so a MethodNotFound response
   * cannot be attributed to an old daemon predating the RPC; it is surfaced
   * like every other shutdown failure instead.
   */
  private async shutdownAndWait(info: DaemonInfo | undefined, force: boolean): Promise<void> {
    // Suppress the backoff reconnect the imminent socket close would trigger;
    // the caller's connect() clears the flag and drives the reconnect itself.
    this.closed = true;
    try {
      await this.call('daemon.shutdown', force ? { force: true } : {});
    } catch (error) {
      const busy = error instanceof DaemonRpcError && error.code === RpcErrorCodes.DaemonBusy;
      const methodMissing =
        error instanceof DaemonRpcError && error.code === RpcErrorCodes.MethodNotFound;
      if (busy || info === undefined || !methodMissing) {
        // A missing RPC (MethodNotFound) is the only signal that this is an
        // old daemon predating daemon.shutdown; every other failure (rpc
        // timeout, not connected, ...) says nothing about the running
        // daemon, so it is surfaced rather than used to justify killing a
        // pid. Nothing was torn down; hand the socket back to the reconnect
        // logic.
        this.closed = false;
        throw error;
      }
      this.log(`daemon.shutdown unavailable (${errorText(error)}); sending SIGTERM`);
      // Confirm the recorded pid is still this daemon before signaling it: a
      // stale daemon.json could point at a pid the OS has since recycled for
      // an unrelated process.
      if (await this.probe(info)) {
        try {
          process.kill(info.pid, 'SIGTERM');
        } catch {
          // Already gone; fall through to the reconnect.
        }
      } else {
        this.log(`daemon at pid ${info.pid} did not answer /healthz; treating it as already gone`);
      }
    }
    if (info !== undefined) await this.waitForExit(info.pid);
  }

  /**
   * Guards against the respawn race described in TASK-104: another window
   * running an older extension can spawn its own daemon between this
   * client's shutdown and its reconnect, and connect() adopts whatever is
   * recorded in daemon.json regardless of who spawned it. Repeats the
   * shutdown against whatever build connect() actually landed on, up to
   * RESTART_BUILD_ATTEMPTS times, so the restart still ends on this bundle
   * rather than silently keeping the older one.
   *
   * A running build that is provably newer than this bundle (isNewerBuild)
   * is left alone rather than shut down: this loop never downgrades a daemon
   * that outpaces its own bundle. Same for a daemon running the unbundled
   * dev sentinel (DEV_DAEMON_BUILD_ID) — a developer chose that daemon on
   * purpose, exactly as checkVersionSkew already leaves it alone.
   */
  private async ensureLatestBuild(force: boolean): Promise<void> {
    const expected = await this.readExpectedBuildId();
    if (expected === undefined) return; // Unbundled dev layout: nothing to compare against.
    for (let attempt = 1; attempt <= RESTART_BUILD_ATTEMPTS; attempt++) {
      const running = await this.readInfo();
      if (running === undefined) return; // connect() would have thrown otherwise.
      if (running.buildId === expected) return;
      if (running.buildId === DEV_DAEMON_BUILD_ID) return;
      if (isNewerBuild(running.buildId, expected)) return;
      this.log(
        `restart reconnected to build ${running.buildId ?? PRE_STAMP_BUILD_KEY} instead of ` +
          `${expected} (attempt ${attempt}/${RESTART_BUILD_ATTEMPTS}); shutting it down too`,
      );
      await this.shutdownAndWait(running, force);
      this.reportedSkewFor = undefined;
      await this.connect();
    }
    const stillRunning = await this.readInfo();
    const runningBuild = stillRunning?.buildId ?? PRE_STAMP_BUILD_KEY;
    throw new Error(
      `SessionPlane daemon restart could not end on build ${expected}: build ${runningBuild} keeps ` +
        'running. Another VS Code window with an older SessionPlane extension is probably respawning ' +
        'it as fast as this one shuts it down — reload or close that window and restart again.',
    );
  }

  /**
   * Closes the current socket without waking the reconnect path. Any RPCs
   * still in flight on it are rejected immediately rather than left to time
   * out after RPC_TIMEOUT_MS: the socket they were sent on is gone, so no
   * reply will ever arrive for them.
   */
  private dropSocket(): void {
    const socket = this.socket;
    if (socket === undefined) return;
    this.socket = undefined;
    socket.onclose = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.close();
    this.failPending(new Error('daemon connection replaced'));
  }

  /** Resolves once the pid is gone or the wait budget runs out. */
  private async waitForExit(pid: number): Promise<void> {
    const deadline = Date.now() + SHUTDOWN_WAIT_MS;
    while (Date.now() < deadline) {
      try {
        process.kill(pid, 0);
      } catch {
        return;
      }
      await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    }
    this.log(`daemon pid ${pid} still alive after ${SHUTDOWN_WAIT_MS}ms; reconnecting anyway`);
  }

  private async readInfo(): Promise<DaemonInfo | undefined> {
    try {
      const raw = await readFile(join(this.stateDir, 'daemon.json'), 'utf8');
      const info = JSON.parse(raw) as DaemonInfo;
      if (typeof info.port !== 'number' || typeof info.token !== 'string') return undefined;
      return info;
    } catch {
      return undefined;
    }
  }

  private async probe(info: DaemonInfo): Promise<boolean> {
    try {
      const response = await fetch(`http://127.0.0.1:${info.port}/healthz`, {
        signal: AbortSignal.timeout(1_500),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  /**
   * True when a daemon is plausibly still starting: this client spawned one
   * within the base wait, or daemon.lock names a live owner (another window's
   * daemon won the spawn race and has not published daemon.json yet).
   */
  private async startupInProgress(): Promise<boolean> {
    const baseWait = this.options.spawnWaitMs ?? SPAWN_WAIT_MS;
    if (this.lastSpawnAt !== undefined && Date.now() - this.lastSpawnAt < baseWait) return true;
    return !this.lockWaitExhausted && (await this.lockOwnerLive());
  }

  /** True when daemon.lock holds an owner file whose pid is a live process. */
  private async lockOwnerLive(): Promise<boolean> {
    const lockDir = join(this.stateDir, DAEMON_LOCK_DIRECTORY);
    let names: string[];
    try {
      names = await readdir(lockDir);
    } catch {
      return false;
    }
    for (const name of names) {
      if (!name.startsWith(LOCK_OWNER_PREFIX) || !name.endsWith(LOCK_OWNER_SUFFIX)) continue;
      try {
        const owner = JSON.parse(await readFile(join(lockDir, name), 'utf8')) as { pid?: unknown };
        if (typeof owner.pid !== 'number' || !Number.isInteger(owner.pid) || owner.pid < 1) continue;
        process.kill(owner.pid, 0);
        return true;
      } catch (error) {
        // EPERM means the process exists but belongs to someone else.
        if ((error as NodeJS.ErrnoException)?.code === 'EPERM') return true;
      }
    }
    return false;
  }

  private async spawnDaemon(): Promise<void> {
    this.lastSpawnAt = Date.now();
    // Scrub debugger/electron env: when the extension host runs under js-debug,
    // NODE_OPTIONS carries its bootloader, which would instrument (and can
    // wedge) the detached daemon.
    const cleanEnv = buildDaemonBaseEnv(process.env);
    // Recover PATH only after scrubbing: the shell subprocess must not load
    // VS Code's debugger either.
    const env = { ...(await withLoginShellPath(cleanEnv)), ...this.options.spawnEnv?.() };
    this.startRefusal = undefined;
    // stderr stays piped for the life of the daemon so its refusal reason is readable; it is always drained.
    const child = spawn(process.execPath, [this.options.daemonScriptPath], {
      detached: true,
      stdio: ['ignore', 'ignore', 'pipe'],
      env,
    });
    let stderrText = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      if (stderrText.length >= STDERR_CAPTURE_MAX_CHARS) return;
      stderrText += chunk;
      const at = stderrText.indexOf(STATE_MIGRATION_REFUSAL_MARKER);
      if (at < 0) return;
      const rest = stderrText.slice(at + STATE_MIGRATION_REFUSAL_MARKER.length);
      const end = rest.indexOf('\n');
      if (end >= 0) this.startRefusal = rest.slice(0, end).trim();
    });
    // The pipe is a socket; unref so it never keeps the extension host's event loop alive.
    (child.stderr as unknown as { unref(): void }).unref();
    child.unref();
  }

  private async waitForInfo(): Promise<DaemonInfo | undefined> {
    const started = Date.now();
    const baseDeadline = started + (this.options.spawnWaitMs ?? SPAWN_WAIT_MS);
    const hardDeadline = started + (this.options.spawnWaitMaxMs ?? SPAWN_WAIT_MAX_MS);
    for (;;) {
      const info = await this.readInfo();
      if (info !== undefined && (await this.probe(info))) return info;
      if (this.closed || this.startRefusal !== undefined) return undefined;
      const now = Date.now();
      if (now >= hardDeadline) return undefined;
      if (now >= baseDeadline && !(await this.lockOwnerLive())) return undefined;
      await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    }
  }

  private async open(info: DaemonInfo): Promise<void> {
    const socket = new WebSocket(`ws://127.0.0.1:${info.port}/rpc?token=${info.token}`);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('daemon connect timeout')), CONNECT_TIMEOUT_MS);
      socket.onopen = () => {
        clearTimeout(timer);
        resolve();
      };
      socket.onerror = () => {
        clearTimeout(timer);
        reject(new Error('daemon connect failed'));
      };
    });

    if (this.closed) {
      socket.close();
      throw new Error(CLIENT_DISPOSED_MESSAGE);
    }
    socket.onmessage = (event) => this.onMessage(String(event.data));
    socket.onclose = () => {
      this.socket = undefined;
      this.failPending(new Error('daemon connection closed'));
      this.options.onStateChange?.('disconnected');
      if (!this.closed) this.scheduleReconnect();
    };
    this.socket = socket;
    this.lastEventSeq = undefined;
    this.reconnectDelay = this.options.reconnectBaseMs ?? RECONNECT_BASE_MS;
    this.connectFailingSince = undefined;
    this.stallReported = false;
    this.lockWaitExhausted = false;
    this.clearRetryTimer();
    this.options.onStateChange?.('connected');
  }

  private scheduleReconnect(): void {
    if (this.closed) return;
    this.clearRetryTimer();
    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(this.reconnectDelay * 2, RECONNECT_MAX_MS);
    this.log(`reconnecting in ${delay}ms`);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      if (this.closed) return;
      void this.connect().catch((error) => {
        if (this.closed) return;
        this.noteConnectFailure(error);
        this.scheduleReconnect();
      });
    }, delay);
  }

  private onMessage(data: string): void {
    let message: {
      id?: number;
      result?: unknown;
      error?: { code: number; message: string; data?: unknown };
      method?: string;
      params?: unknown;
    };
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }
    if (message.id !== undefined) {
      const waiter = this.pending.get(message.id);
      if (waiter === undefined) return;
      this.pending.delete(message.id);
      clearTimeout(waiter.timer);
      if (message.error !== undefined) {
        waiter.reject(new DaemonRpcError(message.error.code, message.error.message, message.error.data));
      } else {
        waiter.resolve(message.result);
      }
    } else if (typeof message.method === 'string') {
      const params = message.params as (EventMap[EventName] & { seq?: unknown }) | undefined;
      if (typeof params?.seq !== 'number' || !Number.isSafeInteger(params.seq) || params.seq < 1) return;
      const gap = this.lastEventSeq !== undefined && params.seq !== this.lastEventSeq + 1;
      this.lastEventSeq = params.seq;
      if (gap) this.log(`daemon notification sequence gap before ${message.method}: refreshing projections`);
      if (gap) this.options.onSequenceGap?.();
      this.options.onEvent?.(
        message.method as EventName,
        params as EventMap[EventName] & { seq: number },
      );
    }
  }

  private failPending(error: Error): void {
    for (const waiter of this.pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    this.pending.clear();
  }

  call<M extends RpcMethod>(
    method: M,
    params: RpcRequestMap[M]['params'],
    timeoutMs = RPC_TIMEOUT_MS,
  ): Promise<RpcRequestMap[M]['result']> {
    const socket = this.socket;
    if (socket === undefined || socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('daemon not connected'));
    }
    const id = this.nextId++;
    socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`rpc timeout: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
    });
  }

  get connected(): boolean {
    return this.socket?.readyState === WebSocket.OPEN;
  }

  dispose(): void {
    this.closed = true;
    this.clearRetryTimer();
    this.failPending(new Error(CLIENT_DISPOSED_MESSAGE));
    this.dropSocket();
  }
}

export class DaemonRpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
  }
}
