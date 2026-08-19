// Daemon log file. The extension spawns the daemon detached with
// stdio: 'ignore', so anything written to stderr is lost; without a file on
// disk a runner crash leaves nothing behind but a status colour.
//
// The sink is a process-wide singleton because the writers are spread across
// modules that never see the daemon's env (runners in particular are built by
// a factory that hands them only their events). DaemonServer configures it
// from the env it was constructed with, so tests pointed at a temp
// VSAGENT_HOME write their log there and never touch a real home directory.

import { appendFileSync, mkdirSync, renameSync, statSync, truncateSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { DaemonEnv } from './env.js';

/** Log file name inside the vsagent state directory. */
const LOG_FILE = 'daemon.log';

/** Kept previous generation, rotated into when the live file fills up. */
const ROTATED_FILE = 'daemon.log.1';

/** Size at which the live file is rotated, in bytes. */
const MAX_BYTES = 2 * 1024 * 1024;

export type LogLevel = 'info' | 'warn' | 'error';

let logPath: string | undefined;

/** Absolute path of the log file for a given daemon env. */
export function daemonLogPath(env: DaemonEnv): string {
  return join(env.vsagentDir, LOG_FILE);
}

/**
 * Point the log at this env's state directory and start a fresh file. Called
 * once per daemon process (and once per server in tests); truncating here is
 * what keeps the file from carrying every past daemon's output forever.
 */
export function configureLog(env: DaemonEnv): void {
  const path = daemonLogPath(env);
  // Both the entry point and the server configure the log, and in a test
  // process several servers share one env. Truncating on every call would
  // throw away lines already written this run, so only a change of file
  // starts over.
  if (path === logPath) return;
  try {
    mkdirSync(env.vsagentDir, { recursive: true });
    truncateSync(path, 0);
  } catch {
    // No file yet, or an unwritable state dir: the first append decides.
  }
  logPath = path;
  log('info', 'log opened');
}

/** Where the log is currently being written, or undefined before configureLog. */
export function currentLogPath(): string | undefined {
  return logPath;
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
