// Single source of truth for the auth_required signal. CC's background daemon
// writes ~/.claude/daemon-auth-status.json when it hits an auth failure but
// does not reliably clear it after re-authentication, so the raw flag goes
// stale (observed: a three-day-old auth_required while sessions ran fine).

import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

/** A flag older than this is noise even when nothing newer contradicts it. */
const AUTH_FLAG_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export async function readAuthRequired(claudeDir: string): Promise<boolean> {
  const path = join(claudeDir, 'daemon-auth-status.json');
  let raw: string;
  let flagMtimeMs: number;
  try {
    flagMtimeMs = (await stat(path)).mtimeMs;
    raw = await readFile(path, 'utf8');
  } catch {
    return false;
  }
  try {
    if ((JSON.parse(raw) as { status?: string }).status !== 'auth_required') return false;
  } catch {
    return false;
  }
  // CC's daemon updating its roster after writing the flag means it has been
  // running since — a live daemon with broken auth rewrites the flag, so an
  // older flag is resolved.
  try {
    const roster = await stat(join(claudeDir, 'daemon', 'roster.json'));
    if (roster.mtimeMs > flagMtimeMs) return false;
  } catch {
    // No roster; fall through to the age check.
  }
  return Date.now() - flagMtimeMs < AUTH_FLAG_MAX_AGE_MS;
}
