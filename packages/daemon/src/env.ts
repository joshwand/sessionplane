// Filesystem locations. Everything is overridable via env vars so integration
// tests can point the daemon at fixture directories.

import { homedir } from 'node:os';
import { join } from 'node:path';

import { DEFAULT_SIDECAR_MAX_BYTES } from '@sessionplane/transcript';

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

/** Positive-integer env override, for tests that force windowed read paths. */
export function envInt(name: string, env: NodeJS.ProcessEnv = process.env): number | undefined {
  const raw = env[name];
  if (raw === undefined) return undefined;
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

/** Env var capping how many bytes of a sidecar transcript are read, newest first. */
export const SIDECAR_MAX_BYTES_ENV = 'VSAGENT_SIDECAR_MAX_BYTES';

/**
 * The sidecar byte window, resolved in one place. Every reader of a sidecar
 * has to use the same number: the feed reduces sidecars into lane content and
 * the subagentTranscript RPC reduces the same files for the reader, and two
 * different windows would show two different conversations for one subagent.
 */
export function resolveSidecarMaxBytes(env: NodeJS.ProcessEnv = process.env): number {
  return envInt(SIDECAR_MAX_BYTES_ENV, env) ?? DEFAULT_SIDECAR_MAX_BYTES;
}
