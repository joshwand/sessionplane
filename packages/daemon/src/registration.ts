// Registration integrity for ~/.sessionplane/daemon.json. The file is the single
// source of truth for which daemon clients should connect to, and two things
// can corrupt it: an exiting daemon unlinking a registration another daemon
// has since written, and a daemon serving on after losing its registration.
// `removeRegistrationIfOwned` closes the first hole; `RegistrationWatchdog`
// closes the second.

import { execFile } from 'node:child_process';
import { lstat, mkdir, readFile, readdir, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';

/** What daemon.json records; mirrors the object main.ts writes on startup. */
export interface DaemonRegistration {
  port: number;
  token: string;
  pid: number;
  version?: string;
  buildId?: string;
  startedAt?: number;
}

/** How often the watchdog re-reads daemon.json. */
export const REGISTRATION_CHECK_INTERVAL_MS = 60_000;

/** How long a /healthz probe of the registered daemon may take. */
export const REGISTRATION_PROBE_TIMEOUT_MS = 1_500;

/** File mode for daemon.json: it carries the bearer token. */
export const REGISTRATION_FILE_MODE = 0o600;

/** Writes daemon.json atomically so discovery clients never parse a partial record. */
export async function writeRegistration(infoPath: string, registration: DaemonRegistration): Promise<void> {
  const temporary = join(dirname(infoPath), `.daemon.json.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify(registration, null, 2), { mode: REGISTRATION_FILE_MODE });
    await rename(temporary, infoPath);
  } finally {
    try { await unlink(temporary); } catch {}
  }
}

/** Directory name for the daemon's lifetime startup election. */
export const DAEMON_LOCK_DIRECTORY = 'daemon.lock';

const LOCK_OWNER_PREFIX = 'owner-';
const LOCK_OWNER_SUFFIX = '.json';

interface DaemonLockIdentity {
  pid: number;
  /** Available on platforms where ps can provide a start-time identity. */
  procStart?: string;
}

/** A held startup election. It remains held until `release()` is called. */
export interface DaemonStartupLock {
  /** False if another owner replaced this lock after this daemon released it. */
  release(): Promise<boolean>;
  /** Lets registration repair prove that this daemon may still publish. */
  isHeld(): Promise<boolean>;
}

function lockDirectory(infoPath: string): string {
  return join(dirname(infoPath), DAEMON_LOCK_DIRECTORY);
}

function ownerFileName(): string {
  return `${LOCK_OWNER_PREFIX}${randomUUID()}${LOCK_OWNER_SUFFIX}`;
}

function isOwnerFileName(name: string): boolean {
  return name.startsWith(LOCK_OWNER_PREFIX) && name.endsWith(LOCK_OWNER_SUFFIX);
}

async function processStart(pid: number): Promise<string | undefined> {
  return new Promise((done) => execFile(
    'ps', ['-p', String(pid), '-o', 'lstart='],
    { env: { ...process.env, TZ: 'UTC', LC_ALL: 'C', LANG: 'C' }, timeout: 1_000 },
    (error, stdout) => done(error ? undefined : stdout.trim() || undefined),
  ));
}

async function currentLockIdentity(): Promise<DaemonLockIdentity | undefined> {
  const procStart = await processStart(process.pid);
  return { pid: process.pid, ...(procStart === undefined ? {} : { procStart }) };
}

/** Returns whether a saved identity is provably gone, live, or unavailable. */
async function lockIdentityState(identity: DaemonLockIdentity): Promise<'stale' | 'live' | 'unknown'> {
  if (!Number.isInteger(identity.pid) || identity.pid < 1 || (identity.procStart !== undefined && (typeof identity.procStart !== 'string' || !identity.procStart))) return 'unknown';
  try {
    process.kill(identity.pid, 0);
  } catch (error: any) {
    return error?.code === 'ESRCH' ? 'stale' : 'unknown';
  }
  const observed = await processStart(identity.pid);
  // Without a start stamp we deliberately never reclaim a live PID. This
  // retains safe startup on platforms where ps cannot report a start time,
  // while ESRCH remains enough to recover an abandoned lock after a crash.
  if (identity.procStart === undefined || observed === undefined) return 'live';
  return observed === identity.procStart ? 'live' : 'stale';
}

async function readLockOwner(path: string): Promise<DaemonLockIdentity | undefined> {
  try {
    const value = JSON.parse(await readFile(path, 'utf8')) as DaemonLockIdentity;
    return Number.isInteger(value.pid) && value.pid > 0 && (value.procStart === undefined || (typeof value.procStart === 'string' && value.procStart))
      ? value
      : undefined;
  } catch {
    return undefined;
  }
}

async function readRegularLockOwner(path: string): Promise<DaemonLockIdentity | undefined> {
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink()) return undefined;
  } catch {
    return undefined;
  }
  return readLockOwner(path);
}

/**
 * Reclaims only a fully-published, provably stale lock. A published lock
 * directory is always nonempty. We remove the exact stale owner child first,
 * then remove the directory only if it is still empty. If another contender
 * has published a replacement in between, rmdir fails and the replacement is
 * left intact.
 */
async function reclaimStaleStartupLock(path: string): Promise<boolean> {
  let entries: string[];
  try {
    entries = await readdir(path);
  } catch {
    return false;
  }
  if (entries.length === 0) {
    try { await rmdir(path); return true; } catch { return false; }
  }
  const [entry] = entries;
  if (entries.length !== 1 || entry === undefined || !isOwnerFileName(entry)) return false;
  const ownerPath = join(path, entry);
  const identity = await readRegularLockOwner(ownerPath);
  if (identity === undefined || await lockIdentityState(identity) !== 'stale') return false;
  try {
    await unlink(ownerPath);
  } catch {
    return false;
  }
  try {
    await rmdir(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Atomically elects one daemon for this SESSIONPLANE_HOME.
 *
 * The owner record is written in a private staging directory before that
 * nonempty directory is renamed into place. Therefore a contender never sees
 * a half-written canonical record. Crash recovery removes only a stale owner
 * file and then an empty directory; it can never remove a newly published
 * contender's nonempty directory based on stale observations.
 */
export async function acquireDaemonStartupLock(infoPath: string): Promise<DaemonStartupLock | undefined> {
  const identity = await currentLockIdentity();
  if (identity === undefined) return undefined;
  const directory = lockDirectory(infoPath);
  const owner = ownerFileName();
  const staging = join(dirname(directory), `.${DAEMON_LOCK_DIRECTORY}.prepare-${randomUUID()}`);
  const discardStaging = async (): Promise<void> => {
    try { await unlink(join(staging, owner)); } catch {}
    try { await rmdir(staging); } catch {}
  };
  try {
    await mkdir(staging, { mode: 0o700 });
    await writeFile(join(staging, owner), JSON.stringify(identity), { mode: REGISTRATION_FILE_MODE });
    try {
      await rename(staging, directory);
    } catch {
      // A live owner is a terminal loser. Only retry if this exact attempt
      // successfully removed a stale/empty canonical directory.
      if (!await reclaimStaleStartupLock(directory)) {
        await discardStaging();
        return undefined;
      }
      try {
        await rename(staging, directory);
      } catch {
        await discardStaging();
        return undefined;
      }
    }
  } catch {
    await discardStaging();
    return undefined;
  }

  const ownerPath = join(directory, owner);
  const isHeld = async (): Promise<boolean> => {
    const actual = await readRegularLockOwner(ownerPath);
    return actual?.pid === identity.pid && actual.procStart === identity.procStart;
  };
  return {
    isHeld,
    async release(): Promise<boolean> {
      if (!await isHeld()) return false;
      try {
        await unlink(ownerPath);
      } catch {
        return false;
      }
      try {
        await rmdir(directory);
        return true;
      } catch {
        // A newly elected contender may already have replaced this empty
        // directory. Its nonempty directory must remain in place.
        return false;
      }
    },
  };
}

async function readRegistration(infoPath: string): Promise<DaemonRegistration | undefined> {
  try {
    const info = JSON.parse(await readFile(infoPath, 'utf8')) as DaemonRegistration;
    if (typeof info.pid !== 'number' || typeof info.port !== 'number') return undefined;
    return info;
  } catch {
    return undefined;
  }
}

/**
 * Unlinks daemon.json only when it still records `pid`. An exiting orphan —
 * a daemon another daemon has replaced in the file — must leave the live
 * daemon's registration alone: deleting it strands the survivor, and the next
 * client to reconnect finds no file, spawns a third daemon, and splits the
 * windows across two servers again.
 *
 * Returns true when the file was removed.
 */
export async function removeRegistrationIfOwned(infoPath: string, pid: number): Promise<boolean> {
  const info = await readRegistration(infoPath);
  // An unreadable file is not proof of foreign ownership; but it is not proof
  // of ours either, and deleting a corrupt file another daemon is about to
  // rewrite costs nothing. Only a well-formed foreign registration is spared.
  if (info !== undefined && info.pid !== pid) return false;
  try {
    await unlink(infoPath);
    return true;
  } catch {
    return false;
  }
}

function defaultIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function defaultProbe(port: number): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/healthz`, {
      signal: AbortSignal.timeout(REGISTRATION_PROBE_TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export interface RegistrationWatchdogOptions {
  infoPath: string;
  /** This daemon's own registration, rewritten verbatim when reclaiming. */
  registration: DaemonRegistration;
  /** True while a runner is mid-turn; yielding waits for it to drain. */
  hasRunningWork: () => boolean;
  /** Pending permission/input is active work and must not be abandoned. */
  hasNeedsInput?: () => boolean;
  /** False after startup ownership was lost; then repair must not publish. */
  canPublish?: () => Promise<boolean>;
  /**
   * Called once, when another live daemon owns the registration and no work
   * is running here. The daemon should shut down: dropping the clients is the
   * point, because their reconnect path reads daemon.json and lands them on
   * the registered daemon.
   */
  onYield: (reason: string) => void;
  log?: (message: string) => void;
  isAlive?: (pid: number) => boolean;
  probe?: (port: number) => Promise<boolean>;
  checkIntervalMs?: number;
}

/**
 * Periodically re-reads daemon.json and keeps this daemon consistent with it.
 *
 * - Names us: nothing to do.
 * - Missing, unparseable, or naming a dead or unresponsive pid: rewrite our
 *   own registration, so a crash — or an older daemon build that still
 *   unlinks unconditionally on exit — heals instead of stranding clients.
 * - Names another daemon that is alive and answering /healthz: that daemon is
 *   the registered one and this one is an orphan. Yield: log, wait for any
 *   mid-turn runner to finish, then hand control to onYield exactly once.
 */
export class RegistrationWatchdog {
  private readonly infoPath: string;
  private readonly registration: DaemonRegistration;
  private readonly hasRunningWork: () => boolean;
  private readonly hasNeedsInput: () => boolean;
  private readonly canPublish: () => Promise<boolean>;
  private readonly onYield: (reason: string) => void;
  private readonly log: (message: string) => void;
  private readonly isAlive: (pid: number) => boolean;
  private readonly probe: (port: number) => Promise<boolean>;
  private readonly checkIntervalMs: number;
  private timer: ReturnType<typeof setInterval> | undefined;
  private stopped = false;
  private yielded = false;
  /** Pid already logged as owning the file, so a wait does not spam the log. */
  private loggedYieldTo: number | undefined;
  /** Guards against overlapping async ticks on a slow probe. */
  private ticking = false;
  private tickWaiters: (() => void)[] = [];

  constructor(options: RegistrationWatchdogOptions) {
    this.infoPath = options.infoPath;
    this.registration = options.registration;
    this.hasRunningWork = options.hasRunningWork;
    this.hasNeedsInput = options.hasNeedsInput ?? (() => false);
    this.canPublish = options.canPublish ?? (async () => true);
    this.onYield = options.onYield;
    this.log = options.log ?? (() => {});
    this.isAlive = options.isAlive ?? defaultIsAlive;
    this.probe = options.probe ?? defaultProbe;
    this.checkIntervalMs = options.checkIntervalMs ?? REGISTRATION_CHECK_INTERVAL_MS;
  }

  start(): void {
    if (this.timer !== undefined) return;
    this.stopped = false;
    this.timer = setInterval(() => void this.tick(), this.checkIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer === undefined) return;
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Stops future passes and waits for a publication already in flight. */
  async stopAndWait(): Promise<void> {
    this.stop();
    if (!this.ticking) return;
    await new Promise<void>((resolve) => this.tickWaiters.push(resolve));
  }

  /** One pass of the check. Exposed for tests. */
  async tick(): Promise<void> {
    if (this.stopped || this.yielded || this.ticking) return;
    this.ticking = true;
    try {
      await this.check();
    } finally {
      this.ticking = false;
      for (const done of this.tickWaiters.splice(0)) done();
    }
  }

  private async check(): Promise<void> {
    const info = await readRegistration(this.infoPath);
    if (info !== undefined && info.pid === this.registration.pid) return;

    const foreignLive =
      info !== undefined && this.isAlive(info.pid) && (await this.probe(info.port));
    if (!foreignLive) {
      // Nobody live owns the file: reclaim it, whether it is missing, corrupt
      // or pointing at a daemon that has died without cleaning up.
      if (!await this.canPublish()) {
        this.log(`daemon startup ownership is absent; not rewriting daemon.json for pid ${this.registration.pid}`);
        return;
      }
      this.log(`daemon.json lost or stale; rewriting registration for pid ${this.registration.pid}`);
      try {
        await writeRegistration(this.infoPath, this.registration);
      } catch (error) {
        this.log(`failed to rewrite daemon.json: ${String(error)}`);
      }
      return;
    }

    if (info.pid !== this.loggedYieldTo) {
      this.loggedYieldTo = info.pid;
      this.log(
        `daemon.json is owned by live daemon pid ${info.pid}; yielding when no work is running`,
      );
    }
    if (this.hasRunningWork() || this.hasNeedsInput()) return;
    this.yielded = true;
    this.stop();
    this.onYield(`registration owned by daemon pid ${info.pid}`);
  }
}
