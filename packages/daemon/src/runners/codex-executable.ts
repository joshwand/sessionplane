// Codex is optional. A machine without the CLI installed still has a ~/.codex
// path and still resolves a `codex` command name, so the only way to know
// whether Codex can run is to look for the executable itself. Spawning to find
// out fails with ENOENT deep inside an RPC handler, which is what this avoids.

import { accessSync, constants } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

/** Overrides the command name or path used to launch Codex. */
export const CODEX_EXECUTABLE_ENV = 'SESSIONPLANE_CODEX_EXECUTABLE';

/** The command name Codex installs on PATH. */
export const DEFAULT_CODEX_EXECUTABLE = 'codex';

/** Windows executable suffixes, used when the configured name has none. */
const WINDOWS_EXTENSIONS = ['.exe', '.cmd', '.bat', '.com'];

export function resolveCodexExecutable(env: NodeJS.ProcessEnv = process.env): string {
  return env[CODEX_EXECUTABLE_ENV] ?? DEFAULT_CODEX_EXECUTABLE;
}

function isExecutableFile(candidate: string): boolean {
  try {
    accessSync(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function candidatesFor(name: string): string[] {
  if (process.platform !== 'win32') return [name];
  const pathext = (process.env['PATHEXT'] ?? WINDOWS_EXTENSIONS.join(delimiter)).split(delimiter);
  const hasExtension = pathext.some((ext) => name.toLowerCase().endsWith(ext.toLowerCase()));
  return hasExtension ? [name] : [name, ...pathext.map((ext) => `${name}${ext}`)];
}

/** The absolute path a command name would launch from, or undefined when it resolves to nothing. */
export function findExecutable(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  for (const candidate of candidatesFor(name)) {
    if (isAbsolute(candidate) || candidate.includes('/') || candidate.includes('\\')) {
      if (isExecutableFile(candidate)) return candidate;
      continue;
    }
    for (const dir of (env['PATH'] ?? '').split(delimiter)) {
      if (dir === '') continue;
      const full = join(dir, candidate);
      if (isExecutableFile(full)) return full;
    }
  }
  return undefined;
}

/** The absolute path Codex would launch from, or undefined when it is not installed. */
export function findCodexExecutable(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return findExecutable(resolveCodexExecutable(env), env);
}

/** Whether Codex can be launched at all. */
export function isCodexInstalled(env: NodeJS.ProcessEnv = process.env): boolean {
  return findCodexExecutable(env) !== undefined;
}
