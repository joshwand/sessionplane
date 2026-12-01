// Durable per-session read/unread state (TASK-10, design: session-read-state.md).
//
// One versioned JSON file under the SessionPlane home holds a store-level seed time
// and, per session, a read watermark plus an optional "marked unread" flag.
// Whether a session is unread is derived from that record and the session's
// current status and activity time; nothing derived is persisted.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

import type { AgentProvider, SessionStatus } from '@sessionplane/protocol';

import type { DaemonEnv } from './env.js';

export const READ_STATE_VERSION = 1;
const READ_STATE_FILE_NAME = 'read-state.json';

export interface ReadRecord {
  /** Owning runtime, so pruning can spare a source whose listing failed. */
  provider?: AgentProvider;
  /** ISO watermark: activity at or before this time has been seen. */
  readAt?: string;
  /** Keeps the session unread until the next read event. */
  markedUnread?: boolean;
}

interface ReadStateFile {
  version: number;
  seededAt: string;
  sessions: Record<string, ReadRecord>;
}

/** The inputs the unread formula needs from a published session. */
export interface UnreadInput {
  sessionId: string;
  status: SessionStatus;
  lastActivityAt: string;
  /** Observation time of the transition into needs-input, when known. */
  needsInputSince?: string;
}

export function readStatePath(env: DaemonEnv): string {
  return join(env.stateDir, READ_STATE_FILE_NAME);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isIsoTime(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

function parseFile(raw: string): ReadStateFile | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed) || parsed['version'] !== READ_STATE_VERSION) return undefined;
  const seededAt = parsed['seededAt'];
  if (!isIsoTime(seededAt)) return undefined;
  const sessions: Record<string, ReadRecord> = {};
  const rawSessions = parsed['sessions'];
  if (isRecord(rawSessions)) {
    for (const [id, value] of Object.entries(rawSessions)) {
      if (!isRecord(value)) continue;
      const record: ReadRecord = {};
      if (value['provider'] === 'claude' || value['provider'] === 'codex') record.provider = value['provider'];
      if (isIsoTime(value['readAt'])) record.readAt = value['readAt'];
      if (value['markedUnread'] === true) record.markedUnread = true;
      sessions[id] = record;
    }
  }
  return { version: READ_STATE_VERSION, seededAt, sessions };
}

function laterOf(a: string, b: string): string {
  return Date.parse(a) >= Date.parse(b) ? a : b;
}

export class ReadStateStore {
  private writeChain: Promise<void> = Promise.resolve();

  private constructor(
    private readonly path: string,
    readonly seededAt: string,
    private readonly records: Map<string, ReadRecord>,
    private readonly now: () => Date,
  ) {}

  /**
   * Load the store, creating it (with seededAt = now) when the file is missing
   * or unreadable, so existing history starts read rather than unread.
   */
  static async open(path: string, now: () => Date = () => new Date()): Promise<ReadStateStore> {
    let file: ReadStateFile | undefined;
    try {
      file = parseFile(await readFile(path, 'utf8'));
    } catch {
      file = undefined;
    }
    if (file !== undefined) {
      return new ReadStateStore(path, file.seededAt, new Map(Object.entries(file.sessions)), now);
    }
    const store = new ReadStateStore(path, now().toISOString(), new Map(), now);
    await store.flush();
    return store;
  }

  /** Apply the design's unread formula. */
  isUnread(input: UnreadInput): boolean {
    const record = this.records.get(input.sessionId);
    if (record?.markedUnread === true) return true;
    const watermark = Date.parse(record?.readAt ?? this.seededAt);
    if (input.status !== 'running' && Date.parse(input.lastActivityAt) > watermark) return true;
    if (input.status === 'needs-input') {
      const since = Date.parse(input.needsInputSince ?? input.lastActivityAt);
      if (since > watermark) return true;
    }
    return false;
  }

  /**
   * Mark sessions read or unread. `lastActivityAt` supplies each session's
   * activity time so a read watermark is never earlier than it. Returns the
   * ids whose record changed.
   */
  mark(
    sessions: { sessionId: string; lastActivityAt: string; provider?: AgentProvider }[],
    read: boolean,
  ): string[] {
    const changed: string[] = [];
    const nowIso = this.now().toISOString();
    for (const { sessionId, lastActivityAt, provider } of sessions) {
      const before = this.records.get(sessionId);
      const owner = provider === undefined ? {} : { provider };
      const after: ReadRecord = read
        ? { ...owner, readAt: laterOf(nowIso, lastActivityAt) }
        : { ...owner, ...(before?.readAt === undefined ? {} : { readAt: before.readAt }), markedUnread: true };
      if (before?.readAt === after.readAt && before?.markedUnread === after.markedUnread && before?.provider === after.provider) continue;
      this.records.set(sessionId, after);
      changed.push(sessionId);
    }
    return changed;
  }

  /**
   * Drop records for sessions not in `live`, sparing records owned by a
   * provider in `incomplete` (its listing failed, so absence proves nothing).
   * Records without a provider are Claude's. Returns the dropped ids.
   */
  prune(live: ReadonlySet<string>, incomplete: ReadonlySet<AgentProvider> = new Set()): string[] {
    const dropped: string[] = [];
    for (const [id, record] of [...this.records]) {
      if (live.has(id)) continue;
      if (incomplete.has(record.provider ?? 'claude')) continue;
      this.records.delete(id);
      dropped.push(id);
    }
    return dropped;
  }

  /** Persist the current state; writes are serialized and atomic via rename. */
  flush(): Promise<void> {
    const file: ReadStateFile = {
      version: READ_STATE_VERSION,
      seededAt: this.seededAt,
      sessions: Object.fromEntries(this.records),
    };
    const next = this.writeChain.then(async () => {
      await mkdir(dirname(this.path), { recursive: true });
      const tempPath = join(dirname(this.path), `.${randomUUID()}.tmp`);
      await writeFile(tempPath, JSON.stringify(file, null, 2));
      await rename(tempPath, this.path);
    });
    this.writeChain = next.catch(() => undefined);
    return next;
  }
}
