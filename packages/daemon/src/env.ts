// Filesystem locations. Everything is overridable via env vars so integration
// tests can point the daemon at fixture directories.

import { homedir } from 'node:os';
import { join } from 'node:path';

export interface DaemonEnv {
  /** Claude Code home (default ~/.claude). */
  claudeDir: string;
  /** CC's big state blob (default ~/.claude.json). */
  claudeStateFile: string;
  /** Our own state dir (default ~/.vsagent). */
  vsagentDir: string;
  /** Codex home. Optional in tests/embedders; resolved production environments enable Codex. */
  codexHome?: string;
}

export function resolveEnv(env: NodeJS.ProcessEnv = process.env): DaemonEnv {
  const home = homedir();
  const claudeDir = env['VSAGENT_CLAUDE_DIR'] ?? join(home, '.claude');
  const claudeStateFile = env['VSAGENT_CLAUDE_STATE_FILE'] ?? join(home, '.claude.json');
  const vsagentDir = env['VSAGENT_HOME'] ?? join(home, '.vsagent');
  const codexHome = env['VSAGENT_CODEX_HOME'] ?? env['CODEX_HOME'] ?? join(home, '.codex');
  return { claudeDir, claudeStateFile, vsagentDir, codexHome };
}

export function daemonInfoPath(env: DaemonEnv): string {
  return join(env.vsagentDir, 'daemon.json');
}
