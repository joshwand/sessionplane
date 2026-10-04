/**
 * Enumerates runner supervisors left behind in a root directory (one
 * subdirectory per supervisor) and verifies each one's identity from its
 * status.json: the recorded supervisor pid must be alive and its process start
 * time must equal the recorded one.  A pid that is alive with a different start
 * time belongs to an unrelated process (pid reuse) and is never touched.
 */
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { processAlive, processStartTime } from './process-identity.js';
import { EXIT_FILE, LOCK_FILE, STATUS_FILE, type SupervisorStatus } from './runner-supervisor.js';
import type { ExitInfo, ExitReason } from './protocol.js';

export type SupervisorExit = ExitInfo & { endOffset: number; reason: ExitReason };

interface Found { directory: string; status: SupervisorStatus; }

/** Verified running supervisor; `status.token` and `status.socketPath` are what an attach needs. */
export interface LiveSupervisor extends Found { state: 'live'; }
/** The child has exited (exit.json exists). `supervisorAlive` is true when the verified supervisor is still lingering, so its log tail can still be collected over the socket. */
export interface ExitedSupervisor extends Found { state: 'exited'; exit: SupervisorExit; supervisorAlive: boolean; }
/** The recorded supervisor pid is gone and no exit.json was written (it was killed). */
export interface StaleSupervisor extends Found { state: 'stale'; }
/** The recorded pid is alive but its start time differs: the pid was reused by another process. */
export interface MismatchedSupervisor extends Found { state: 'mismatch'; actualStartTime: string; }
/** The pid is alive but its start time cannot be read now, or was never recorded, so identity cannot be proven. */
export interface UnverifiableSupervisor extends Found { state: 'unverifiable'; }
/** No readable status.json (a supervisor that is still starting, or an unrelated directory). */
export interface UnreadableSupervisor { state: 'unreadable'; directory: string; }

export type DiscoveredSupervisor =
  | LiveSupervisor | ExitedSupervisor | StaleSupervisor | MismatchedSupervisor | UnverifiableSupervisor | UnreadableSupervisor;

export interface DiscoveryOptions {
  /**
   * Remove the leftover lock and socket file of a `stale` supervisor (dead pid, no exit.json).
   * Nothing else is ever deleted or signalled; default false.
   */
  removeStaleState?: boolean;
}

function readJson(path: string): unknown {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return undefined; }
}

function parseStatus(value: unknown): SupervisorStatus | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const v = value as Record<string, unknown>;
  if (!Number.isInteger(v.supervisorPid) || (v.supervisorPid as number) < 1) return undefined;
  if (typeof v.socketPath !== 'string' || typeof v.token !== 'string') return undefined;
  return value as SupervisorStatus;
}

async function classify(directory: string, options: DiscoveryOptions): Promise<DiscoveredSupervisor> {
  const status = parseStatus(readJson(join(directory, STATUS_FILE)));
  if (!status) return { state: 'unreadable', directory };
  const found: Found = { directory, status };
  const alive = processAlive(status.supervisorPid);
  let verified = false;
  let mismatch: MismatchedSupervisor | undefined;
  let unverifiable = false;
  if (alive) {
    const actual = status.supervisorStartTime === undefined ? undefined : await processStartTime(status.supervisorPid);
    if (actual === undefined) unverifiable = true;
    else if (actual === status.supervisorStartTime) verified = true;
    else mismatch = { state: 'mismatch', ...found, actualStartTime: actual };
  }
  const exit = readJson(join(directory, EXIT_FILE));
  if (exit !== undefined && !mismatch) return { state: 'exited', ...found, exit: exit as SupervisorExit, supervisorAlive: verified };
  if (verified) return { state: 'live', ...found };
  if (mismatch) return mismatch;
  if (unverifiable) return { state: 'unverifiable', ...found };
  if (options.removeStaleState) {
    rmSync(join(directory, LOCK_FILE), { force: true });
    rmSync(status.socketPath, { force: true });
  }
  return { state: 'stale', ...found };
}

/** Classifies every immediate subdirectory of `root`; a missing root yields an empty list. */
export async function discoverSupervisors(root: string, options: DiscoveryOptions = {}): Promise<DiscoveredSupervisor[]> {
  let names: string[];
  try {
    names = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  return Promise.all(names.map((name) => classify(join(root, name), options)));
}
