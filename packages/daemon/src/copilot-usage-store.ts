// Durable per-session GitHub Copilot usage totals, so the figures in
// Session.copilotUsage (see CopilotSessionUsage in @sessionplane/protocol)
// survive a daemon restart instead of living only in memory.
//
// One JSON file under the daemon's state dir maps sessionId to running
// totals. Only counters are stored: credits, request counts and token
// counts. No secret, token, credential or prompt content is ever written
// here.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

import type { CopilotSessionUsage } from '@sessionplane/protocol';

import type { DaemonEnv } from './env.js';

const USAGE_FILE_NAME = 'copilot-usage.json';

/** Delay used to coalesce bursts of per-request deltas into one disk write. */
export const COPILOT_USAGE_SAVE_DEBOUNCE_MS = 500;

const USAGE_FIELDS = [
  'credits',
  'requests',
  'inputTokens',
  'outputTokens',
  'cacheReadTokens',
  'cacheCreationTokens',
] as const satisfies readonly (keyof CopilotSessionUsage)[];

/** Location of the usage file inside the daemon's state dir. */
export function copilotUsageStorePath(env: DaemonEnv): string {
  return join(env.stateDir, USAGE_FILE_NAME);
}

/** A zeroed totals record. */
export function emptyCopilotUsage(): CopilotSessionUsage {
  return {
    credits: 0,
    requests: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
  };
}

function parseUsage(value: unknown): CopilotSessionUsage | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const usage = emptyCopilotUsage();
  for (const field of USAGE_FIELDS) {
    const n = record[field];
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return undefined;
    usage[field] = n;
  }
  return usage;
}

/**
 * Read the store. A missing or corrupt file yields an empty map, and entries
 * whose fields are not finite non-negative numbers are dropped.
 */
export async function loadCopilotUsageStore(
  path: string,
): Promise<Map<string, CopilotSessionUsage>> {
  const result = new Map<string, CopilotSessionUsage>();
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return result;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return result;
  for (const [sessionId, value] of Object.entries(raw)) {
    const usage = parseUsage(value);
    if (usage) result.set(sessionId, usage);
  }
  return result;
}

/**
 * Overwrite the store with `entries`. Writes a temp file in the same
 * directory and renames it into place so readers never see a partial file.
 */
export async function saveCopilotUsageStore(
  path: string,
  entries: Map<string, CopilotSessionUsage>,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tempPath = join(dirname(path), `.${randomUUID()}.tmp`);
  await writeFile(tempPath, JSON.stringify(Object.fromEntries(entries), null, 2));
  await rename(tempPath, path);
}

/**
 * In-memory usage totals backed by the usage file. Mutations schedule a
 * debounced save; saves run one at a time, in order, so an older snapshot
 * never lands after a newer one.
 */
export class CopilotUsageStore {
  private readonly entries = new Map<string, CopilotSessionUsage>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private dirty = false;
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private readonly path: string,
    private readonly debounceMs: number = COPILOT_USAGE_SAVE_DEBOUNCE_MS,
  ) {}

  /** Replace in-memory totals with the contents of the file. */
  async load(): Promise<void> {
    this.entries.clear();
    for (const [id, usage] of await loadCopilotUsageStore(this.path)) {
      this.entries.set(id, usage);
    }
  }

  /** Totals for a session, or undefined when none are recorded. Returns a copy. */
  get(sessionId: string): CopilotSessionUsage | undefined {
    const usage = this.entries.get(sessionId);
    return usage ? { ...usage } : undefined;
  }

  /** Add `delta` (any subset of fields) to the session's totals and schedule a save. Returns the new totals. */
  add(sessionId: string, delta: Partial<CopilotSessionUsage>): CopilotSessionUsage {
    const usage = this.entries.get(sessionId) ?? emptyCopilotUsage();
    for (const field of USAGE_FIELDS) {
      const n = delta[field];
      if (typeof n === 'number' && Number.isFinite(n) && n > 0) usage[field] += n;
    }
    this.entries.set(sessionId, usage);
    this.scheduleSave();
    return { ...usage };
  }

  /** Remove a session's totals and schedule a save. Returns whether it existed. */
  delete(sessionId: string): boolean {
    const existed = this.entries.delete(sessionId);
    if (existed) this.scheduleSave();
    return existed;
  }

  /** Cancel any pending debounce and write the current state now; resolves once all queued writes finish. */
  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (this.dirty) this.enqueueWrite();
    return this.chain;
  }

  private scheduleSave(): void {
    this.dirty = true;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.enqueueWrite();
    }, this.debounceMs);
    this.timer.unref?.();
  }

  private enqueueWrite(): void {
    this.dirty = false;
    const snapshot = new Map(Array.from(this.entries, ([k, v]) => [k, { ...v }] as const));
    this.chain = this.chain
      .catch(() => undefined)
      .then(() => saveCopilotUsageStore(this.path, snapshot));
  }
}
