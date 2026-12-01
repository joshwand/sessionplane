// Daemon log file. The extension spawns the daemon detached with stderr piped
// and only scans it for a startup refusal, so other stderr output is lost; without a file on
// disk a runner crash leaves nothing behind but a status colour.
//
// The sink is a process-wide singleton because the writers are spread across
// modules that never see the daemon's env (runners in particular are built by
// a factory that hands them only their events). DaemonServer configures it
// from the env it was constructed with, so tests pointed at a temp
// SESSIONPLANE_HOME write their log there and never touch a real home directory.

import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { DaemonEnv } from './env.js';

/** Log file name inside the SessionPlane state directory. */
const LOG_FILE = 'daemon.log';

/** Kept previous generation, rotated into when the live file fills up. */
const ROTATED_FILE = 'daemon.log.1';

/** Size at which the live file is rotated, in bytes. */
const MAX_BYTES = 2 * 1024 * 1024;

export type LogLevel = 'info' | 'warn' | 'error';

let logPath: string | undefined;

/** Absolute path of the log file for a given daemon env. */
export function daemonLogPath(env: DaemonEnv): string {
  return join(env.stateDir, LOG_FILE);
}

/**
 * Point the log at this env's state directory and start a fresh file, keeping
 * the previous daemon's as daemon.log.1. Starting over is what bounds the
 * file; keeping one generation is what lets a crash still be read after the
 * next spawn, which is the case this file exists for — the extension respawns
 * the daemon the moment a user touches SessionPlane again, and a log that truncated
 * on start would have wiped the crash before anyone looked.
 *
 * Both the entry point and the server call this. A repeat call for the same
 * path is a no-op rather than another rotation, so lines already written this
 * run stay put; a call naming a different path moves the log there, which in
 * production never happens and in a test process means the last server
 * constructed owns the sink.
 */
export function configureLog(env: DaemonEnv): void {
  const path = daemonLogPath(env);
  if (path === logPath) return;
  try {
    mkdirSync(env.stateDir, { recursive: true });
    if (statSync(path).size > 0) renameSync(path, join(env.stateDir, ROTATED_FILE));
  } catch {
    // No file yet, or an unwritable state dir: the first append decides.
  }
  logPath = path;
  log('info', 'log opened');
}

/**
 * Append one timestamped line. Synchronous on purpose: a crash on the way out
 * is exactly the case this file exists for, and a queued async write would not
 * survive it.
 */
export function log(level: LogLevel, message: string): void {
  const path = logPath;
  if (path === undefined) return;
  const line = `${new Date().toISOString()} ${level.toUpperCase()} ${message}\n`;
  try {
    rotateIfFull(path);
    appendFileSync(path, line);
  } catch {
    // A log that cannot be written must not take the daemon down with it.
  }
}

/** Render an unknown thrown value with its stack when it has one. */
export function describeError(error: unknown): string {
  if (error instanceof Error) {
    return error.stack !== undefined && error.stack.length > 0
      ? error.stack
      : `${error.name}: ${error.message}`;
  }
  return String(error);
}

function rotateIfFull(path: string): void {
  let size = 0;
  try {
    size = statSync(path).size;
  } catch {
    return; // Not there yet; nothing to rotate.
  }
  if (size < MAX_BYTES) return;
  renameSync(path, join(dirname(path), ROTATED_FILE));
}
