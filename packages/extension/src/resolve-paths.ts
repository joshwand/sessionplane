import { promises as fs } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

/** Maximum candidates checked per resolvePaths request; extras are ignored. */
export const MAX_RESOLVE_PATHS = 200;
/** Maximum filesystem checks in flight at once. */
const RESOLVE_CONCURRENCY = 16;

const NETWORK_PATH = /^(?:\\\\|\/\/|[a-z][a-z0-9+.-]+:\/\/)/i;

/** True for UNC paths and URL-style locations, which are never probed. */
export function isRemoteLocation(path: string): boolean {
  return NETWORK_PATH.test(path);
}

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

async function resolveOne(root: string, candidate: string): Promise<string | undefined> {
  if (candidate === '' || candidate.includes('\0') || isRemoteLocation(candidate)) return undefined;
  const absolute = isAbsolute(candidate) ? resolve(candidate) : resolve(root, candidate);
  try {
    const real = await fs.realpath(absolute);
    if (!isInside(root, real)) return undefined;
    const stat = await fs.stat(real);
    return stat.isFile() ? absolute : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Maps each candidate that is an existing regular file inside `root` (after
 * symlink resolution) to its absolute path. Relative candidates resolve against
 * `root`. Returns an empty map when the root is unknown or unreadable.
 */
export async function resolveProjectPaths(
  root: string | undefined,
  candidates: readonly string[],
): Promise<Record<string, string>> {
  const resolved: Record<string, string> = {};
  if (root === undefined || root === '') return resolved;
  let realRoot: string;
  try {
    realRoot = await fs.realpath(root);
  } catch {
    return resolved;
  }
  const unique = [...new Set(candidates.slice(0, MAX_RESOLVE_PATHS))];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < unique.length) {
      const candidate = unique[next++]!;
      const hit = await resolveOne(realRoot, candidate);
      if (hit !== undefined) resolved[candidate] = hit;
    }
  };
  await Promise.all(Array.from({ length: Math.min(RESOLVE_CONCURRENCY, unique.length) }, worker));
  return resolved;
}
