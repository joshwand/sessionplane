import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Prefix of the per-launch temporary directory holding an app-server socket. */
export const SOCKET_DIR_PREFIX = 'sessionplane-codex-';
const PIDFILE_NAME = 'server.json';
/** A directory without a pidfile is only removed once older than this (its launch may be in progress). */
const UNRECORDED_DIR_MIN_AGE_MS = 60_000;

export interface ProcessIdentity {
  pid: number;
  /** `ps` start time; distinguishes a live process from a recycled pid. */
  start: string;
}

function psField(field: string, pid: number): string | undefined {
  try {
    const out = execFileSync('ps', ['-o', `${field}=`, '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return out.length === 0 ? undefined : out;
  } catch {
    return undefined;
  }
}

/** Identity of a live process, or undefined when it does not exist. */
export function processIdentity(pid: number): ProcessIdentity | undefined {
  const start = psField('lstart', pid);
  return start === undefined ? undefined : { pid, start };
}

export function currentProcessIdentity(): ProcessIdentity | undefined {
  return processIdentity(process.pid);
}

function isSame(identity: ProcessIdentity): boolean {
  return processIdentity(identity.pid)?.start === identity.start;
}

export interface SweepResult { killed: number[]; removed: string[] }

/**
 * Kills app-servers that a SessionPlane daemon launched and then abandoned (the daemon
 * was killed without running cleanup) and removes their socket directories. A
 * directory is only touched when its owning daemon is gone and, before any signal,
 * the recorded server pid still has the recorded start time and a command line
 * naming that directory's socket.
 */
export function sweepOrphanedCodexServers(base: string = tmpdir()): SweepResult {
  const result: SweepResult = { killed: [], removed: [] };
  const uid = process.getuid?.();
  let names: string[];
  try { names = readdirSync(base).filter((name) => name.startsWith(SOCKET_DIR_PREFIX)); } catch { return result; }
  for (const name of names) {
    const dir = join(base, name);
    try {
      const stat = statSync(dir);
      if (uid !== undefined && stat.uid !== uid) continue;
      let record: { server?: ProcessIdentity; owner?: ProcessIdentity } | undefined;
      try { record = JSON.parse(readFileSync(join(dir, PIDFILE_NAME), 'utf8')) as typeof record; } catch { record = undefined; }
      if (record === undefined && Date.now() - stat.mtimeMs < UNRECORDED_DIR_MIN_AGE_MS) continue;
      if (record?.owner !== undefined && isSame(record.owner)) continue;
      if (record?.server !== undefined && isSame(record.server)) {
        const command = psField('command', record.server.pid) ?? '';
        if (!command.includes(`--listen unix://${dir}`)) continue;
        process.kill(record.server.pid, 'SIGTERM');
        result.killed.push(record.server.pid);
      }
      rmSync(dir, { recursive: true, force: true });
      result.removed.push(dir);
    } catch { /* leave directories that cannot be inspected */ }
  }
  return result;
}

/**
 * Removes socket directories named `prefix*` under `base` whose app-server and
 * owning daemon are both gone. Never signals a process: a directory whose server
 * or owner is still alive, or whose launch may be in progress, is left alone.
 * Returns the removed directories.
 */
export function removeDeadCodexSocketDirs(prefix: string, base: string = tmpdir()): string[] {
  const removed: string[] = [];
  const uid = process.getuid?.();
  let names: string[];
  try { names = readdirSync(base).filter((name) => name.startsWith(prefix)); } catch { return removed; }
  for (const name of names) {
    const dir = join(base, name);
    try {
      const stat = statSync(dir);
      if (uid !== undefined && stat.uid !== uid) continue;
      let record: { server?: ProcessIdentity; owner?: ProcessIdentity } | undefined;
      try { record = JSON.parse(readFileSync(join(dir, PIDFILE_NAME), 'utf8')) as typeof record; } catch { record = undefined; }
      if (record === undefined && Date.now() - stat.mtimeMs < UNRECORDED_DIR_MIN_AGE_MS) continue;
      if (record?.owner !== undefined && isSame(record.owner)) continue;
      if (record?.server !== undefined && isSame(record.server)) continue;
      rmSync(dir, { recursive: true, force: true });
      removed.push(dir);
    } catch { /* leave directories that cannot be inspected */ }
  }
  return removed;
}
