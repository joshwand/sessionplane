// VS Code launched from the desktop often has the system PATH rather than the
// user's interactive-shell PATH. The daemon is detached from that host, so
// MCP commands such as npx would otherwise lose version-manager shims.

import { execFile as execFileCallback } from 'node:child_process';
import { existsSync } from 'node:fs';
import { userInfo } from 'node:os';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';

const execFile = promisify(execFileCallback);
const START = '\u001esessionplane-path:';
const END = '\u001f';
const MAX_PATH_BYTES = 32 * 1024;

export type LoginShellRunner = (
  shell: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
) => Promise<string>;

/**
 * GUI-launched editors can omit asdf's shim directory even when it owns the
 * configured Codex/MCP command. Honor ASDF_DATA_DIR when the user moved it.
 */
export function withAsdfShims(
  env: NodeJS.ProcessEnv,
  exists: (path: string) => boolean = existsSync,
): NodeJS.ProcessEnv {
  if (process.platform === 'win32') return env;
  const dataDir = env['ASDF_DATA_DIR'] ?? (env['HOME'] === undefined || env['HOME'].length === 0
    ? undefined
    : join(env['HOME'], '.asdf'));
  if (dataDir === undefined) return env;
  const shims = join(dataDir, 'shims');
  try {
    if (!exists(shims)) return env;
  } catch {
    return env;
  }
  // Empty entries have PATH's defined current-directory meaning; retain them.
  const current = env['PATH']?.split(delimiter) ?? [];
  if (current.includes(shims)) return env;
  // Do not replace a command that the launch environment already selected.
  return { ...env, PATH: [...current, shims].join(delimiter) };
}

/** Extract the marked PATH from a login shell's output, ignoring shell startup chatter. */
export function loginShellPath(output: string): string | undefined {
  const start = output.lastIndexOf(START);
  if (start < 0) return undefined;
  const end = output.indexOf(END, start + START.length);
  if (end < 0) return undefined;
  const path = output.slice(start + START.length, end);
  return path.length > 0 && path.length <= MAX_PATH_BYTES && !/[\0\r\n]/.test(path) ? path : undefined;
}

/**
 * Add the user's interactive login-shell PATH to an environment for a
 * detached child. Failure deliberately preserves the inherited environment:
 * a custom shell must never stop the daemon from starting.
 */
export async function recoverLoginShellPath(
  env: NodeJS.ProcessEnv,
  shell: string | undefined,
  run: LoginShellRunner = async (executable, args, childEnv) => {
    const { stdout } = await execFile(executable, [...args], {
      env: childEnv,
      encoding: 'utf8',
      timeout: 3_000,
      maxBuffer: MAX_PATH_BYTES * 2,
    });
    return String(stdout);
  },
): Promise<NodeJS.ProcessEnv> {
  if (process.platform === 'win32') return env;
  if (shell === undefined || !shell.startsWith('/')) return env;
  try {
    const output = await run(shell, ['-ilc', `printf '${START}%s${END}' "$PATH"`], env);
    const path = loginShellPath(output);
    return path === undefined ? env : { ...env, PATH: path };
  } catch {
    return env;
  }
}

export async function withLoginShellPath(env: NodeJS.ProcessEnv = process.env): Promise<NodeJS.ProcessEnv> {
  try {
    return withAsdfShims(
      await recoverLoginShellPath(env, env['SHELL'] ?? userInfo().shell ?? undefined),
    );
  } catch {
    return withAsdfShims(env);
  }
}
