// Durable starred and recent model IDs, keyed per provider profile or per
// provider (unprofiled CLI auth). One JSON file under the daemon's state dir,
// written atomically like model-list-store.ts. Holds model IDs only, no secrets.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

import {
  MODEL_PICKER_RECENTS_LIMIT,
  MODEL_SHORTLIST_STAR_LIMIT,
  type ModelShortlist,
  type ModelShortlistKey,
} from '@sessionplane/protocol';

import type { DaemonEnv } from './env.js';

const STORE_VERSION = 1;
const PROFILE_PREFIX = 'profile:';
const PROVIDER_PREFIX = 'provider:';
const KNOWN_PROVIDERS = ['claude', 'codex'];

export type ModelShortlistStore = Map<string, ModelShortlist>;

export function modelShortlistStorePath(env: DaemonEnv): string {
  return join(env.vsagentDir, 'model-shortlist.json');
}

/** The one place the key encoding lives. */
export function shortlistKeyString(key: ModelShortlistKey): string {
  return 'profileId' in key ? `${PROFILE_PREFIX}${key.profileId}` : `${PROVIDER_PREFIX}${key.provider}`;
}

/** Validate an untrusted key; undefined when malformed. */
export function parseShortlistKey(value: unknown): ModelShortlistKey | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { profileId, provider } = value as { profileId?: unknown; provider?: unknown };
  if (typeof profileId === 'string' && profileId.trim() !== '' && provider === undefined) return { profileId };
  if (typeof provider === 'string' && KNOWN_PROVIDERS.includes(provider) && profileId === undefined) {
    return { provider: provider as 'claude' | 'codex' };
  }
  return undefined;
}

function isValidKeyString(key: string): boolean {
  if (key.startsWith(PROFILE_PREFIX)) return key.length > PROFILE_PREFIX.length;
  if (key.startsWith(PROVIDER_PREFIX)) return KNOWN_PROVIDERS.includes(key.slice(PROVIDER_PREFIX.length));
  return false;
}

function cleanIds(value: unknown, limit: number): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || item.trim() === '' || out.includes(item)) continue;
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

/** Missing, corrupt, or garbage content loads as empty (per file or per entry). */
export async function loadModelShortlistStore(path: string): Promise<ModelShortlistStore> {
  const store: ModelShortlistStore = new Map();
  try {
    const raw = JSON.parse(await readFile(path, 'utf8')) as { version?: unknown; entries?: unknown };
    if (raw.version !== STORE_VERSION || typeof raw.entries !== 'object' || raw.entries === null) return store;
    for (const [key, entry] of Object.entries(raw.entries)) {
      if (!isValidKeyString(key) || typeof entry !== 'object' || entry === null) continue;
      const { starred, recents } = entry as { starred?: unknown; recents?: unknown };
      store.set(key, {
        starred: cleanIds(starred, MODEL_SHORTLIST_STAR_LIMIT),
        recents: cleanIds(recents, MODEL_PICKER_RECENTS_LIMIT),
      });
    }
  } catch {
    return new Map();
  }
  return store;
}

/** Atomic temp-file plus rename write. */
export async function saveModelShortlistStore(path: string, store: ModelShortlistStore): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const body = { version: STORE_VERSION, entries: Object.fromEntries(store) };
  const tempPath = join(dirname(path), `.${randomUUID()}.tmp`);
  await writeFile(tempPath, JSON.stringify(body, null, 2));
  await rename(tempPath, path);
}

export function shortlistFor(store: ModelShortlistStore, key: ModelShortlistKey): ModelShortlist {
  const entry = store.get(shortlistKeyString(key));
  return { starred: [...(entry?.starred ?? [])], recents: [...(entry?.recents ?? [])] };
}

/** Move-to-front, dedupe, cap. Returns false when the head already was `modelId`. */
export function recordRecent(store: ModelShortlistStore, key: ModelShortlistKey, modelId: string): boolean {
  const current = shortlistFor(store, key);
  if (current.recents[0] === modelId) return false;
  current.recents = [modelId, ...current.recents.filter((id) => id !== modelId)].slice(0, MODEL_PICKER_RECENTS_LIMIT);
  store.set(shortlistKeyString(key), current);
  return true;
}

export type StarResult = 'changed' | 'unchanged' | 'limit';

export function setStarred(
  store: ModelShortlistStore,
  key: ModelShortlistKey,
  modelId: string,
  starred: boolean,
): StarResult {
  const current = shortlistFor(store, key);
  const has = current.starred.includes(modelId);
  if (has === starred) return 'unchanged';
  if (starred) {
    if (current.starred.length >= MODEL_SHORTLIST_STAR_LIMIT) return 'limit';
    current.starred.push(modelId);
  } else {
    current.starred = current.starred.filter((id) => id !== modelId);
  }
  store.set(shortlistKeyString(key), current);
  return 'changed';
}
