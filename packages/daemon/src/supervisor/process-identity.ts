/**
 * Process identity: a pid alone can be reused by an unrelated process, so a
 * supervisor is identified by its pid together with the process start time.
 * The start time is the text printed by `ps -o lstart=`, rendered in UTC with
 * the C locale so it is stable across readings and across user locales.
 */
import { execFile } from 'node:child_process';

export const PROCESS_START_COMMAND = 'ps';
export const PROCESS_START_ARGS = (pid: number): string[] => ['-p', String(pid), '-o', 'lstart='];
export const PROCESS_START_ENV = { TZ: 'UTC', LC_ALL: 'C', LANG: 'C' } as const;
const PROCESS_START_TIMEOUT_MS = 2_000;

/** Start time of `pid`, or undefined when the process does not exist or `ps` fails. */
export function processStartTime(pid: number): Promise<string | undefined> {
  return new Promise((done) => execFile(
    PROCESS_START_COMMAND, PROCESS_START_ARGS(pid),
    { env: { ...process.env, ...PROCESS_START_ENV }, timeout: PROCESS_START_TIMEOUT_MS },
    (error, stdout) => done(error ? undefined : stdout.trim() || undefined),
  ));
}

/** Whether a process with this pid exists (EPERM means it exists but belongs to another user). */
export function processAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}
