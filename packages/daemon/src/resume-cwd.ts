import { statSync } from 'node:fs';
import type { Session } from '@sessionplane/protocol';

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

export type ResumeCwd = { cwd: string } | { missing: string[] };

/**
 * The directory a Claude session should be spawned in on resume. The last
 * recorded cwd wins while it exists; when it has been deleted (a removed agent
 * worktree, typically) the launch cwd stands in, since Claude Code locates the
 * transcript through that directory. Spawning into a missing directory fails
 * with ENOENT, which the SDK misreports as a native-binary launch failure, so
 * a caller gets the missing directories back to report by name instead.
 */
export function resolveResumeCwd(session: Pick<Session, 'project' | 'launchCwd'>): ResumeCwd {
  const last = session.project.rootPath;
  if (isDirectory(last)) return { cwd: last };
  const launch = session.launchCwd;
  if (launch !== undefined && isDirectory(launch)) return { cwd: launch };
  return { missing: launch !== undefined && launch !== last ? [last, launch] : [last] };
}

export function missingCwdMessage(sessionId: string, missing: string[]): string {
  return `cannot resume session ${sessionId}: working directory no longer exists: ${missing.join(', ')}`;
}
