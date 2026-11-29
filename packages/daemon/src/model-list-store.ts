// Durable record of the last known model list per provider, so a 'done'
// session (no live runner anywhere) can still populate its composer model
// picker after a daemon restart instead of showing an empty list.
//
// Deliberately minimal, mirroring profile-fallback-store.ts: one JSON file
// under the daemon's own state dir, mapping AgentProvider to the ModelChoice
// list a runner for that provider last reported. Nothing else lives here,
// and a ModelChoice carries no secret (value/displayName/description only),
// so this file is safe to write in full on every update.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

import type { AgentProvider } from '@sessionplane/protocol';

import type { DaemonEnv } from './env.js';
import type { ModelChoice } from './runners/runner.js';

type ModelListStoreShape = Partial<Record<AgentProvider, ModelChoice[]>>;

/** File name chosen to read as "the model list cache file" next to daemon.json. */
export function modelListStorePath(env: DaemonEnv): string {
  return join(env.vsagentDir, 'model-list-cache.json');
}

/**
 * Read the store, tolerating a missing or corrupt file the same way every
 * other daemon-owned JSON file on disk does: treat it as empty rather than
 * failing daemon startup over it.
 */
export async function loadModelListStore(
  path: string,
): Promise<Map<AgentProvider, ModelChoice[]>> {
  try {
    const raw = JSON.parse(await readFile(path, 'utf8')) as ModelListStoreShape;
    return new Map(Object.entries(raw) as [AgentProvider, ModelChoice[]][]);
  } catch {
    return new Map();
  }
}

/**
 * Overwrite the store with `entries`. Creates the containing directory if
 * needed. Writes to a temp file in the same directory and renames it into
 * place, so a crash or concurrent read mid-write never observes a partial
 * file: rename is atomic on the same filesystem, unlike writeFile in place.
 */
export async function saveModelListStore(
  path: string,
  entries: Map<AgentProvider, ModelChoice[]>,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const shape: ModelListStoreShape = Object.fromEntries(entries);
  const tempPath = join(dirname(path), `.${randomUUID()}.tmp`);
  await writeFile(tempPath, JSON.stringify(shape, null, 2));
  await rename(tempPath, path);
}
