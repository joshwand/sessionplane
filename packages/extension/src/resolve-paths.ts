import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

/** Maximum candidates checked per resolvePaths request; extras are ignored. */
export const MAX_RESOLVE_PATHS = 200;
/** Maximum filesystem checks in flight at once. */
const RESOLVE_CONCURRENCY = 16;

const NETWORK_PATH = /^(?:\\\\|\/\/|[a-z][a-z0-9+.-]+:\/\/)/i;

/** True for UNC paths and URL-style locations, which are never probed. */
export function isRemoteLocation(path: string): boolean {
  return NETWORK_PATH.test(path);
}

export function isInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/** Expands a leading `~` or `~/`; `~user/...` is left unexpanded and never resolves. */
function expandHome(candidate: string, home: string): string | undefined {
  if (candidate === '~') return home;
  if (candidate.startsWith('~/')) return join(home, candidate.slice(2));
  if (candidate.startsWith('~')) return undefined;
  return candidate;
}

async function resolveOne(
  roots: readonly string[],
  root: string,
  home: string,
  candidate: string,
): Promise<string | undefined> {
  if (candidate === '' || candidate.includes('\0') || isRemoteLocation(candidate)) return undefined;
  const expanded = expandHome(candidate, home);
  if (expanded === undefined) return undefined;
  const absolute = isAbsolute(expanded) ? resolve(expanded) : resolve(root, expanded);
  try {
    const real = await fs.realpath(absolute);
    if (!roots.some((allowed) => isInside(allowed, real))) return undefined;
    const stat = await fs.stat(real);
    return stat.isFile() || stat.isDirectory() ? absolute : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Maps each candidate that is an existing regular file or directory to its absolute path,
 * provided its real path (after symlink resolution) is inside `root` or inside the
 * home directory. Relative candidates resolve against `root`; a leading `~` or `~/`
 * expands to `homeDir` (default: the current user's home), while `~user/...` never
 * resolves. If the home directory cannot be resolved, only `root` is accepted.
 * Returns undefined when the root is unknown or unreadable, so callers can
 * tell "could not check" apart from "none exist".
 */
export async function resolveProjectPaths(
  root: string | undefined,
  candidates: readonly string[],
  homeDir: string = homedir(),
): Promise<Record<string, string> | undefined> {
  const resolved: Record<string, string> = {};
  if (root === undefined || root === '') return undefined;
  let realRoot: string;
  try {
    realRoot = await fs.realpath(root);
  } catch {
    return undefined;
  }
  const roots = [realRoot];
  try {
    roots.push(await fs.realpath(homeDir));
  } catch {
    // Home is unreadable: fall back to root-only containment.
  }
  const unique = [...new Set(candidates.slice(0, MAX_RESOLVE_PATHS))];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < unique.length) {
      const candidate = unique[next++]!;
      const hit = await resolveOne(roots, realRoot, homeDir, candidate);
      if (hit !== undefined) resolved[candidate] = hit;
    }
  };
  await Promise.all(Array.from({ length: Math.min(RESOLVE_CONCURRENCY, unique.length) }, worker));
  return resolved;
}

/**
 * True when the real path of `target` is inside the real path of `root` or of
 * `homeDir`; the same containment rule `resolveProjectPaths` applies. False when
 * the target or the root cannot be resolved.
 */
export async function isWithinProjectOrHome(
  root: string,
  target: string,
  homeDir: string = homedir(),
): Promise<boolean> {
  try {
    const real = await fs.realpath(target);
    const allowed = [await fs.realpath(root)];
    try {
      allowed.push(await fs.realpath(homeDir));
    } catch {
      // Home is unreadable: fall back to root-only containment.
    }
    return allowed.some((dir) => isInside(dir, real));
  } catch {
    return false;
  }
}
