// Registration integrity for ~/.vsagent/daemon.json. The file is the single
// source of truth for which daemon clients should connect to, and two things
// can corrupt it: an exiting daemon unlinking a registration another daemon
// has since written, and a daemon serving on after losing its registration.
// `removeRegistrationIfOwned` closes the first hole; `RegistrationWatchdog`
// closes the second.

import { readFile, unlink, writeFile } from 'node:fs/promises';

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
  private readonly onYield: (reason: string) => void;
  private readonly log: (message: string) => void;
  private readonly isAlive: (pid: number) => boolean;
  private readonly probe: (port: number) => Promise<boolean>;
  private readonly checkIntervalMs: number;
  private timer: ReturnType<typeof setInterval> | undefined;
  private yielded = false;
  /** Pid already logged as owning the file, so a wait does not spam the log. */
  private loggedYieldTo: number | undefined;
  /** Guards against overlapping async ticks on a slow probe. */
  private ticking = false;

  constructor(options: RegistrationWatchdogOptions) {
    this.infoPath = options.infoPath;
    this.registration = options.registration;
    this.hasRunningWork = options.hasRunningWork;
    this.onYield = options.onYield;
    this.log = options.log ?? (() => {});
    this.isAlive = options.isAlive ?? defaultIsAlive;
    this.probe = options.probe ?? defaultProbe;
    this.checkIntervalMs = options.checkIntervalMs ?? REGISTRATION_CHECK_INTERVAL_MS;
  }

  start(): void {
    if (this.timer !== undefined) return;
    this.timer = setInterval(() => void this.tick(), this.checkIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer === undefined) return;
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** One pass of the check. Exposed for tests. */
  async tick(): Promise<void> {
    if (this.yielded || this.ticking) return;
    this.ticking = true;
    try {
      await this.check();
    } finally {
      this.ticking = false;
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
      this.log(`daemon.json lost or stale; rewriting registration for pid ${this.registration.pid}`);
      try {
        await writeFile(this.infoPath, JSON.stringify(this.registration, null, 2), {
          mode: REGISTRATION_FILE_MODE,
        });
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
    if (this.hasRunningWork()) return;
    this.yielded = true;
    this.stop();
    this.onYield(`registration owned by daemon pid ${info.pid}`);
  }
}
