/**
 * Process identity: a pid alone can be reused by an unrelated process, so a
 * supervisor is identified by its pid together with the process start time.
 * The start time is an opaque string compared only for equality; its format
 * depends on the platform and is never parsed by callers:
 *   - linux:  field 22 of /proc/<pid>/stat, the start time in clock ticks since
 *             boot (decimal digits).  Tick resolution, no locale dependence.
 *   - darwin and other platforms: the text printed by `ps -o lstart=`, rendered
 *             in UTC with the C locale (for example "Thu Jan  1 00:00:00 1970").
 *             Its resolution is one second, so a pid recycled by a process
 *             started within the same second as the original is not detected.
 * Values from different platforms are never comparable.
 */
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';

export const PROCESS_START_COMMAND = 'ps';
export const PROCESS_START_ARGS = (pid: number): string[] => ['-p', String(pid), '-o', 'lstart='];
export const PROCESS_START_ENV = { TZ: 'UTC', LC_ALL: 'C', LANG: 'C' } as const;
const PROCESS_START_TIMEOUT_MS = 2_000;

export const PROC_STAT_PATH = (pid: number): string => `/proc/${pid}/stat`;
/** Field number (1-based, per proc(5)) of `starttime` in /proc/<pid>/stat. */
const PROC_STAT_STARTTIME_FIELD = 22;
/** Fields 1 (pid) and 2 (comm) precede the text after the last ')', whose first field is number 3. */
const PROC_STAT_FIRST_FIELD_AFTER_COMM = 3;

/**
 * Extracts `starttime` from the contents of /proc/<pid>/stat.  The comm field is
 * parenthesised and may itself contain spaces and parentheses, so parsing starts
 * after the last ')'.  Returns undefined if the text is malformed.
 */
export function parseProcStatStartTime(stat: string): string | undefined {
  const close = stat.lastIndexOf(')');
  if (close < 0) return undefined;
  const fields = stat.slice(close + 1).trim().split(/\s+/);
  const value = fields[PROC_STAT_STARTTIME_FIELD - PROC_STAT_FIRST_FIELD_AFTER_COMM];
  return value !== undefined && /^\d+$/.test(value) ? value : undefined;
}

async function linuxStartTime(pid: number): Promise<string | undefined> {
  try { return parseProcStatStartTime(await readFile(PROC_STAT_PATH(pid), 'utf8')); } catch { return undefined; }
}

function psStartTime(pid: number): Promise<string | undefined> {
  return new Promise((done) => execFile(
    PROCESS_START_COMMAND, PROCESS_START_ARGS(pid),
    { env: { ...process.env, ...PROCESS_START_ENV }, timeout: PROCESS_START_TIMEOUT_MS },
    (error, stdout) => done(error ? undefined : stdout.trim() || undefined),
  ));
}

/** Start-time identity of `pid` (format per platform, see the file comment), or undefined when the process does not exist or cannot be read. */
export function processStartTime(pid: number): Promise<string | undefined> {
  return process.platform === 'linux' ? linuxStartTime(pid) : psStartTime(pid);
}

/** Whether a process with this pid exists (EPERM means it exists but belongs to another user). */
export function processAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}
