// One-time move of the daemon state directory from ~/.vsagent to ~/.sessionplane.
// It runs at daemon startup before the startup lock or the new directory exist.
// The old directory is only moved while nothing still uses it: a live old daemon
// or job supervisor makes the migration refuse (the daemon then fails to start
// with an error naming what to stop). Anything whose liveness cannot be proven
// either way counts as alive. The move is a single atomic rename; there is never
// a copy-then-delete fallback.

import { readdir, readFile, rename, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import { verifyProcessIdentity } from './job-supervisor.js';
import { DAEMON_LOCK_DIRECTORY } from './registration.js';
import { removeDeadCodexSocketDirs } from './runners/codex-orphans.js';
import { processAlive, processStartTime } from './supervisor/process-identity.js';

export const LEGACY_STATE_DIRECTORY_NAME = '.vsagent';
export const STATE_DIRECTORY_NAME = '.sessionplane';
export const STATE_HOME_ENV = 'SESSIONPLANE_HOME';
export const LEGACY_CODEX_DIR_PREFIX = 'vsagent-codex-';
const REGISTRATION_FILE = 'daemon.json';
const JOBS_DIRECTORY = 'jobs';
const SUPERVISOR_DESCRIPTOR = 'supervisor.json';
const LOCK_OWNER_PREFIX = 'owner-';
const HEALTH_PROBE_TIMEOUT_MS = 1_500;
/** A recycled pid is recognized when its start time is later than the registration by more than this (ps start times have one-second resolution). */
const START_SKEW_TOLERANCE_MS = 5_000;
/** Shape of `ps lstart` on darwin ("Thu Jan  1 00:00:00 1970"); any other start-time format is not comparable to startedAt. */
const LSTART_FORMAT = /^[A-Za-z]{3} [A-Za-z]{3}\s+\d{1,2} \d{2}:\d{2}:\d{2} \d{4}$/;

export type Liveness = 'alive' | 'dead' | 'unknown';

export interface LegacyDaemonRecord { pid: number; port?: number | undefined; startedAt?: number | undefined; procStart?: string | undefined }
export interface LegacySupervisorRecord { pid: number; procStart: string }

/** Injectable liveness checks; each answers 'unknown' when it cannot decide. */
export interface LegacyLivenessProbe {
  /** A daemon recorded in the old daemon.json or in an old daemon.lock owner file. */
  daemon(record: LegacyDaemonRecord): Promise<Liveness>;
  /** A job supervisor recorded in jobs/<id>/supervisor.json. */
  supervisor(record: LegacySupervisorRecord): Promise<Liveness>;
}

export interface StateMigrationOptions {
  env?: NodeJS.ProcessEnv;
  home?: string;
  tmp?: string;
  probe?: LegacyLivenessProbe;
  /** Directory rename; replaced in tests to simulate EXDEV and permission failures. */
  rename?: (from: string, to: string) => Promise<void>;
}

export interface BlockingProcess { kind: 'daemon' | 'supervisor' | 'unreadable'; description: string }

export type StateMigrationResult =
  | { outcome: 'skipped'; reason: 'env-override' | 'no-legacy-directory' | 'state-directory-exists' }
  | { outcome: 'migrated'; from: string; to: string; removedTempDirs: string[] }
  | { outcome: 'refused'; message: string };

/** Prefix of the daemon's stderr line carrying the refusal; the extension surfaces the text after it. */
export const STATE_MIGRATION_REFUSAL_MARKER = 'SESSIONPLANE_STATE_MIGRATION_REFUSED: ';

async function exists(path: string): Promise<boolean> {
  try { await stat(path); return true; } catch (error) { return (error as NodeJS.ErrnoException).code !== 'ENOENT'; }
}

async function readJson(path: string): Promise<{ value?: unknown; missing: boolean }> {
  try { return { value: JSON.parse(await readFile(path, 'utf8')), missing: false }; } catch (error) {
    return { missing: (error as NodeJS.ErrnoException).code === 'ENOENT' };
  }
}

async function defaultHealthy(port: number): Promise<boolean> {
  try { return (await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(HEALTH_PROBE_TIMEOUT_MS) })).ok; } catch { return false; }
}

/**
 * Production probe. A daemon is alive when its pid exists and either answers
 * /healthz or has a process start time not later than its registration. A pid
 * that exists but cannot be classified is 'unknown'. Supervisors reuse the pid
 * plus process-start-time proof of job-supervisor.ts.
 */
export const defaultLegacyProbe: LegacyLivenessProbe = {
  async daemon(record) {
    if (!processAlive(record.pid)) return 'dead';
    if (record.procStart !== undefined) {
      const verdict = await verifyProcessIdentity({ pid: record.pid, procStart: record.procStart, verifiedAt: '' });
      return verdict === 'matched' ? 'alive' : verdict === 'unavailable' ? 'unknown' : 'dead';
    }
    if (record.port !== undefined && await defaultHealthy(record.port)) return 'alive';
    if (record.startedAt !== undefined) {
      const started = await processStartTime(record.pid);
      const parsed = started !== undefined && LSTART_FORMAT.test(started) ? Date.parse(`${started} UTC`) : Number.NaN;
      if (Number.isFinite(parsed) && parsed > record.startedAt + START_SKEW_TOLERANCE_MS) return 'dead';
    }
    return 'unknown';
  },
  async supervisor(record) {
    const verdict = await verifyProcessIdentity({ pid: record.pid, procStart: record.procStart, verifiedAt: '' });
    return verdict === 'matched' ? 'alive' : verdict === 'unavailable' ? 'unknown' : 'dead';
  },
};

function pidOf(value: unknown): number | undefined {
  const pid = (value as { pid?: unknown } | undefined)?.pid;
  return typeof pid === 'number' && Number.isInteger(pid) && pid > 0 ? pid : undefined;
}

async function findBlockers(legacyDir: string, probe: LegacyLivenessProbe): Promise<BlockingProcess[]> {
  const blockers: BlockingProcess[] = [];
  const check = async (kind: BlockingProcess['kind'], label: string, verdict: Promise<Liveness>): Promise<void> => {
    const result = await verdict;
    if (result !== 'dead') blockers.push({ kind, description: result === 'unknown' ? `${label} (liveness could not be verified)` : label });
  };

  const registration = await readJson(join(legacyDir, REGISTRATION_FILE));
  if (!registration.missing) {
    const pid = pidOf(registration.value);
    if (pid === undefined) blockers.push({ kind: 'unreadable', description: `${REGISTRATION_FILE} is unreadable or has no pid` });
    else {
      const v = registration.value as { port?: unknown; startedAt?: unknown };
      await check('daemon', `old daemon pid ${pid}`, probe.daemon({
        pid,
        port: typeof v.port === 'number' ? v.port : undefined,
        startedAt: typeof v.startedAt === 'number' ? v.startedAt : undefined,
      }));
    }
  }

  // A daemon that is still starting holds daemon.lock before it publishes daemon.json.
  const lockDir = join(legacyDir, DAEMON_LOCK_DIRECTORY);
  let lockEntries: string[] = [];
  try { lockEntries = await readdir(lockDir); } catch { /* no lock */ }
  for (const entry of lockEntries.filter((name) => name.startsWith(LOCK_OWNER_PREFIX))) {
    const owner = await readJson(join(lockDir, entry));
    const pid = pidOf(owner.value);
    if (pid === undefined) blockers.push({ kind: 'unreadable', description: `${DAEMON_LOCK_DIRECTORY}/${entry} is unreadable or has no pid` });
    else await check('daemon', `old daemon pid ${pid} (startup lock)`, probe.daemon({ pid, procStart: typeof (owner.value as { procStart?: unknown }).procStart === 'string' ? (owner.value as { procStart: string }).procStart : undefined }));
  }

  // Only detached job supervisors (jobs/<id>/supervisor.json) are scanned. The runner
  // supervisors under supervisor/ have no production importers, so no old directory holds them.
  let jobIds: string[] = [];
  try { jobIds = (await readdir(join(legacyDir, JOBS_DIRECTORY), { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name).sort(); } catch { /* no jobs */ }
  for (const jobId of jobIds) {
    const descriptor = await readJson(join(legacyDir, JOBS_DIRECTORY, jobId, SUPERVISOR_DESCRIPTOR));
    if (descriptor.missing) continue;
    const identity = (descriptor.value as { supervisor?: { pid?: unknown; procStart?: unknown } } | undefined)?.supervisor;
    const pid = pidOf(identity);
    if (pid === undefined || typeof identity?.procStart !== 'string') {
      blockers.push({ kind: 'unreadable', description: `job ${jobId}: ${SUPERVISOR_DESCRIPTOR} is unreadable or has no supervisor identity` });
    } else {
      await check('supervisor', `job ${jobId} supervisor pid ${pid}`, probe.supervisor({ pid, procStart: identity.procStart }));
    }
  }
  return blockers;
}

function refusal(legacyDir: string, detail: string, blockers: BlockingProcess[] = []): StateMigrationResult {
  const list = blockers.length > 0 ? ` Still running or unverified: ${blockers.map((b) => b.description).join('; ')}.` : '';
  return { outcome: 'refused', message: `SessionPlane cannot migrate ${legacyDir}: ${detail}.${list}` };
}

/**
 * Moves the legacy state directory to the new default location when that is
 * safe. Refuses (result 'refused', nothing created or changed) when the old
 * daemon or an old job supervisor may still be running, or the rename fails.
 */
export async function migrateLegacyState(options: StateMigrationOptions = {}): Promise<StateMigrationResult> {
  const env = options.env ?? process.env;
  if (env[STATE_HOME_ENV] !== undefined) return { outcome: 'skipped', reason: 'env-override' };
  const home = options.home ?? homedir();
  const legacyDir = join(home, LEGACY_STATE_DIRECTORY_NAME);
  const stateDir = join(home, STATE_DIRECTORY_NAME);
  if (!(await exists(legacyDir))) return { outcome: 'skipped', reason: 'no-legacy-directory' };
  if (await exists(stateDir)) return { outcome: 'skipped', reason: 'state-directory-exists' };

  const blockers = await findBlockers(legacyDir, options.probe ?? defaultLegacyProbe);
  if (blockers.length > 0) {
    return refusal(legacyDir, 'the previous vsagent daemon or its jobs are still running. Stop the old vsagent daemon and its jobs, then reload VS Code', blockers);
  }
  try {
    await (options.rename ?? rename)(legacyDir, stateDir);
  } catch (error) {
    // A concurrent daemon startup may have performed the same move first.
    if (!(await exists(legacyDir)) && await exists(stateDir)) return { outcome: 'skipped', reason: 'state-directory-exists' };
    return refusal(legacyDir, `renaming it to ${stateDir} failed (${(error as NodeJS.ErrnoException).code ?? String(error)}); both directories are unchanged. Move the directory manually`);
  }
  return { outcome: 'migrated', from: legacyDir, to: stateDir, removedTempDirs: removeDeadCodexSocketDirs(LEGACY_CODEX_DIR_PREFIX, options.tmp ?? tmpdir()) };
}
