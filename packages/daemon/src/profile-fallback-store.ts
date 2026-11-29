// Durable record of provider-fallback state, so a session's activeProfileId
// and profileHistory (see Session in @sessionplane/protocol) survive a daemon
// restart instead of living only in DaemonServer's in-memory maps.
//
// Deliberately minimal: one JSON file under the daemon's own state dir,
// mapping sessionId to the profile id currently driving it and the switch
// records that got it there. Nothing else lives here. In particular, this
// file never carries a secret: ProfileSwitchRecord is `{ profileId,
// statusDetail, at }` and PersistedProfileState adds only another profile id
// string, never a credential from the (never-persisted) profile chain.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

import type { ProfileSwitchRecord } from '@sessionplane/protocol';

import type { DaemonEnv } from './env.js';

export interface PersistedProfileState {
  activeProfileId: string;
  profileHistory: ProfileSwitchRecord[];
}

type ProfileFallbackStoreShape = Record<string, PersistedProfileState>;

/** File name chosen to read as "the fallback history file" next to daemon.json. */
export function profileFallbackStorePath(env: DaemonEnv): string {
  return join(env.vsagentDir, 'profile-fallback-history.json');
}

/**
 * Read the store, tolerating a missing or corrupt file the same way every
 * other daemon-owned JSON file on disk does: treat it as empty rather than
 * failing daemon startup over it.
 */
export async function loadProfileFallbackStore(
  path: string,
): Promise<Map<string, PersistedProfileState>> {
  try {
    const raw = JSON.parse(await readFile(path, 'utf8')) as ProfileFallbackStoreShape;
    return new Map(Object.entries(raw));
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
export async function saveProfileFallbackStore(
  path: string,
  entries: Map<string, PersistedProfileState>,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const shape: ProfileFallbackStoreShape = Object.fromEntries(entries);
  const tempPath = join(dirname(path), `.${randomUUID()}.tmp`);
  await writeFile(tempPath, JSON.stringify(shape, null, 2));
  await rename(tempPath, path);
}
