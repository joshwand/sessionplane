// SessionFeed: one per subscribed session. Serves a snapshot (tail window for
// big files, full chain for small ones) and then streams appended/updated
// ChatItems as the transcript grows on disk.

import { stat } from 'node:fs/promises';

import type { ChatItem } from '@sessionplane/protocol';
import {
  ChainReducer,
  JsonlTailReader,
  activeChain,
  buildTree,
  isRecordLine,
  listSidecars,
  loadSidecarChain,
  parseLine,
  readTailWindow,
  snapWindowToTurnStart,
  streamParsedLines,
  subagentsDirFor,
  watchPath,
  type WatchTrigger,
  type ParsedLine,
  type SidecarRef,
  type SubagentSource,
} from '@sessionplane/transcript';

import { envInt, resolveSidecarMaxBytes } from './env.js';
import { describeError, log } from './log.js';
import { latencyTraceEnabled, traceFeedUserItem } from './latency-trace.js';

const FULL_LOAD_LIMIT_BYTES = 8 * 1024 * 1024;
export const TAIL_SNAPSHOT_LINES = 500;

/**
 * How long sidecar-directory events are coalesced before the feed re-reads
 * them. Deliberately much coarser than the transcript watcher's debounce: a
 * running subagent appends to its sidecar on every tool call, and a lane
 * summary is worth a second of latency to avoid re-reducing that sidecar
 * once per append.
 */
export const SIDECAR_REFRESH_DEBOUNCE_MS = 1000;

/**
 * Cap on how long a burst of sidecar events can postpone a refresh. The
 * debounce above resets on every event, so a steady stream of events spaced
 * closer together than the debounce window would otherwise push the refresh
 * back indefinitely. A refresh fires no later than this many ms after the
 * first event in a coalescing burst, regardless of how many more arrive.
 */
export const SIDECAR_REFRESH_MAX_WAIT_MS = SIDECAR_REFRESH_DEBOUNCE_MS * 3;

/**
 * How often the feed re-checks sidecar fingerprints on its own, independent
 * of any directory-level change notification. fs.watch on the subagents
 * directory (or its poll-fallback backstop, which stats the directory itself)
 * only reports entries appearing or disappearing; a file already in the
 * directory growing in place changes neither the directory's mtime nor its
 * size, so directory-level watching alone never notices a running subagent's
 * sidecar growing. This timer drives the same fingerprint diff that a real
 * directory event does, catching growth by stat-ing each sidecar file
 * directly. Runs whether or not fs.watch ever attached (directory absent at
 * feed start, or the watcher errored) as well as when it did.
 */
export const SIDECAR_POLL_INTERVAL_MS = 5000;

/** Marker line types that can change a session's displayed title. */
export const TITLE_MARKER_TYPES: ReadonlySet<string> = new Set(['custom-title', 'ai-title', 'summary']);

export interface SessionFeedOptions {
  /** Transcripts larger than this get a tail-window snapshot instead of a full load. */
  fullLoadLimitBytes?: number;
  /** Minimum line count of a tail-window snapshot. */
  tailSnapshotLines?: number;
  /** Coalescing window for sidecar-directory events, ms. */
  sidecarDebounceMs?: number;
  /** Cap on how long a burst of sidecar events can postpone a refresh, ms. */
  sidecarMaxWaitMs?: number;
  /** Interval for the feed's own fingerprint-diff poll of sidecars, ms. */
  sidecarPollIntervalMs?: number;
  /** Bytes of each sidecar to read, newest first. */
  sidecarMaxBytes?: number;
  /**
   * Called once per drain pass when lines appended after start() include a
   * title marker (custom-title, ai-title, summary). Markers already in the file
   * at start() never fire it.
   */
  onTitleMarker?: () => void;
}

export interface FeedEvents {
  onAppend(item: ChatItem): void;
  onReplace(item: ChatItem): void;
}

export class SessionFeed {
  private reducer: ChainReducer | undefined;
  private reader: JsonlTailReader | undefined;
  private stopWatching: (() => void) | undefined;
  private stopWatchingSidecars: (() => void) | undefined;
  private draining = false;
  private drainQueued = false;
  private queuedSource: WatchTrigger | undefined;
  private refreshingSidecars = false;
  private sidecarRefreshQueued = false;
  private sidecarDebounceTimer: ReturnType<typeof setTimeout> | undefined;
  private sidecarMaxWaitTimer: ReturnType<typeof setTimeout> | undefined;
  private sidecarPollTimer: ReturnType<typeof setInterval> | undefined;
  /** Set by dispose() and checked after every await in a sidecar reload, so a
   * refresh already in flight when dispose() runs cannot write into state a
   * later start() rebuilds from scratch. */
  private disposed = false;
  /** Per-sidecar signature of the last read: jsonl size+mtime, meta size+mtime. */
  private readonly sidecarFingerprints = new Map<string, string>();
  private readonly listeners = new Set<FeedEvents>();
  private readonly fullLoadLimitBytes: number;
  private readonly tailSnapshotLines: number;
  private readonly sidecarDebounceMs: number;
  private readonly sidecarMaxWaitMs: number;
  private readonly sidecarPollIntervalMs: number;
  private readonly sidecarMaxBytes: number;
  private readonly onTitleMarker: (() => void) | undefined;
  /** Reduced subagent conversations, cached for backward paging. */
  private subagents: Map<string, SubagentSource> | undefined;
  /** Byte offset where the tail-window snapshot begins; undefined when fully loaded. */
  private startOffset: number | undefined;

  constructor(
    readonly transcriptPath: string,
    options: SessionFeedOptions = {},
  ) {
    this.fullLoadLimitBytes =
      options.fullLoadLimitBytes ?? envInt('SESSIONPLANE_FULL_LOAD_LIMIT_BYTES') ?? FULL_LOAD_LIMIT_BYTES;
    this.tailSnapshotLines =
      options.tailSnapshotLines ?? envInt('SESSIONPLANE_TAIL_SNAPSHOT_LINES') ?? TAIL_SNAPSHOT_LINES;
    this.sidecarDebounceMs = options.sidecarDebounceMs ?? SIDECAR_REFRESH_DEBOUNCE_MS;
    this.sidecarMaxWaitMs = options.sidecarMaxWaitMs ?? SIDECAR_REFRESH_MAX_WAIT_MS;
    this.sidecarPollIntervalMs = options.sidecarPollIntervalMs ?? SIDECAR_POLL_INTERVAL_MS;
    this.sidecarMaxBytes = options.sidecarMaxBytes ?? resolveSidecarMaxBytes();
    this.onTitleMarker = options.onTitleMarker;
  }

  get listenerCount(): number {
    return this.listeners.size;
  }

  /**
   * Where the snapshot begins in the transcript file: a byte offset for
   * tail-window snapshots (page backward from here), undefined when the whole
   * transcript was loaded.
   */
  get snapshotStartOffset(): number | undefined {
    return this.startOffset;
  }

  /** Subagents map loaded with the snapshot; shared with backward paging. */
  get subagentsCache(): Map<string, SubagentSource> | undefined {
    return this.subagents;
  }

  /**
   * Load the snapshot and begin watching. Idempotent across subscribers.
   *
   * The ChainReducer built here lives as long as the feed does, and the
   * reducer carries the inline-image budget for everything it emits. So the
   * budget is per feed, not per snapshot: a live session that attaches more
   * than the budget's worth of screenshots has every later image elided for
   * the rest of the feed's life, and a second subscriber to a live feed is
   * served the snapshot that spend already produced. Ending the last
   * subscription is what resets it — the server reaps a feed with no
   * listeners, and `dispose` drops the reducer so even a retained feed cannot
   * restart on a spent budget.
   */
  async start(): Promise<ChatItem[]> {
    if (this.reducer !== undefined) return this.reducer.items;
    this.disposed = false;

    // The map is the feed's live cache as well as the reducer's input: the
    // sidecar watcher keeps mutating it for the rest of the feed's life.
    const subagents = new Map<string, SubagentSource>();
    this.subagents = subagents;
    await this.reloadChangedSidecars();
    const reducer = new ChainReducer({ subagents });

    let fileSize = 0;
    let exists = true;
    try {
      fileSize = (await stat(this.transcriptPath)).size;
    } catch {
      // Not written yet (fresh session): serve an empty snapshot; the watcher
      // starts draining once the file appears.
      exists = false;
    }

    let tailOffset = 0;
    if (!exists) {
      // nothing to load
    } else if (fileSize > this.fullLoadLimitBytes) {
      // Huge file: reduce a recent window in file order. Within a recent
      // window, file order matches the active chain in practice. The window
      // start snaps forward to a turn start so the snapshot never opens
      // mid-turn with a tool call whose result fell before the window.
      const window = snapWindowToTurnStart(
        await readTailWindow(this.transcriptPath, this.tailSnapshotLines),
      );
      for (const text of window.lines) {
        const parsed = parseLine(text);
        if (parsed !== null && isRecordLine(parsed)) reducer.feed(parsed);
      }
      tailOffset = window.endOffset;
      this.startOffset = window.startOffset;
    } else {
      const lines: ParsedLine[] = [];
      for await (const parsed of streamParsedLines(this.transcriptPath)) lines.push(parsed);
      for (const record of activeChain(buildTree(lines))) reducer.feed(record);
      tailOffset = fileSize;
    }

    this.reducer = reducer;
    this.reader = new JsonlTailReader(this.transcriptPath, tailOffset);
    this.stopWatching = watchPath(this.transcriptPath, (source) => void this.drain(source));
    // One watch plus poll for the sidecar directory, per subscribed feed. The
    // directory may not exist yet (a session that never delegated); watchPath's
    // poll fallback picks it up the moment the CLI creates it, at the cost of
    // one failing stat per poll tick. The coalescing window lives here rather
    // than in watchPath so it can be driven deterministically.
    this.stopWatchingSidecars = watchPath(
      subagentsDirFor(this.transcriptPath),
      () => this.notifySidecarChange(),
      { debounceMs: 0 },
    );
    // Directory-level watching (fs.watch or its poll-fallback backstop) never
    // sees a sidecar file grow in place, only entries appearing/disappearing.
    // This dedicated poll drives the same notify path on its own schedule so
    // growth is still caught, whether or not fs.watch ever attached.
    this.sidecarPollTimer = setInterval(() => this.notifySidecarChange(), this.sidecarPollIntervalMs);
    this.sidecarPollTimer.unref?.();
    return reducer.items;
  }

  /**
   * Something happened in the sidecar directory, or the feed's own poll timer
   * ticked. Bursts collapse into one refresh at the end of the debounce
   * window (capped by sidecarMaxWaitMs so a steady stream of events cannot
   * postpone it indefinitely); this is also the hook a test drives instead of
   * waiting on fs.watch or real timers.
   */
  notifySidecarChange(): void {
    if (this.sidecarDebounceTimer !== undefined) clearTimeout(this.sidecarDebounceTimer);
    this.sidecarDebounceTimer = setTimeout(() => this.fireSidecarRefresh(), this.sidecarDebounceMs);
    this.sidecarDebounceTimer.unref?.();

    if (this.sidecarMaxWaitTimer === undefined) {
      this.sidecarMaxWaitTimer = setTimeout(() => this.fireSidecarRefresh(), this.sidecarMaxWaitMs);
      this.sidecarMaxWaitTimer.unref?.();
    }
  }

  private fireSidecarRefresh(): void {
    if (this.sidecarDebounceTimer !== undefined) {
      clearTimeout(this.sidecarDebounceTimer);
      this.sidecarDebounceTimer = undefined;
    }
    if (this.sidecarMaxWaitTimer !== undefined) {
      clearTimeout(this.sidecarMaxWaitTimer);
      this.sidecarMaxWaitTimer = undefined;
    }
    void this.refreshSidecars();
  }

  /**
   * Re-read the sidecar directory and push whatever changed into the reducer.
   * Serialized like drain: a refresh arriving mid-refresh queues one more pass
   * rather than interleaving reads.
   */
  async refreshSidecars(): Promise<void> {
    if (this.refreshingSidecars) {
      this.sidecarRefreshQueued = true;
      return;
    }
    this.refreshingSidecars = true;
    try {
      do {
        this.sidecarRefreshQueued = false;
        await this.reloadChangedSidecars();
      } while (this.sidecarRefreshQueued);
    } finally {
      this.refreshingSidecars = false;
    }
  }

  /**
   * Signature of a sidecar as it stands on disk. The meta file's size and
   * mtime are part of it, not merely whether it exists: a sidecar's
   * .meta.json — which carries the spawning toolUseId — is often written
   * after the conversation has already started, and its content (e.g. the
   * toolUseId arriving) can change again after that with the jsonl untouched.
   * A presence-only signature would miss that second change.
   */
  private async fingerprint(ref: SidecarRef): Promise<string> {
    let jsonlSize = -1;
    let jsonlMtime = -1;
    try {
      const s = await stat(ref.jsonlPath);
      jsonlSize = s.size;
      jsonlMtime = s.mtimeMs;
    } catch {
      // Vanished between readdir and stat: a fingerprint of its absence.
    }
    let metaSize = -1;
    let metaMtime = -1;
    if (ref.metaPath !== undefined) {
      try {
        const m = await stat(ref.metaPath);
        metaSize = m.size;
        metaMtime = m.mtimeMs;
      } catch {
        // Meta vanished between readdir and stat.
      }
    }
    return `${jsonlSize}:${jsonlMtime}:${metaSize}:${metaMtime}`;
  }

  /**
   * Diff the sidecars on disk against the fingerprints from the last read and
   * reload only what changed. Before the reducer exists this just fills the
   * map the snapshot will be reduced against; afterwards each reload goes
   * through attachSubagent, whose returned items are emitted as replacements.
   */
  private async reloadChangedSidecars(): Promise<void> {
    const subagents = this.subagents;
    if (subagents === undefined) return;

    const refs = await listSidecars(this.transcriptPath);
    if (this.disposed) return;
    const seen = new Set<string>();
    for (const ref of refs) {
      seen.add(ref.agentId);
      const signature = await this.fingerprint(ref);
      if (this.disposed) return;
      if (this.sidecarFingerprints.get(ref.agentId) === signature) continue;

      // No toolUseId means no Agent call in the main transcript to stitch onto.
      // The fingerprint is still recorded, so the reload happens once its
      // metadata lands rather than on every event until then.
      if (ref.toolUseId === undefined) {
        this.sidecarFingerprints.set(ref.agentId, signature);
        continue;
      }

      // The sidecar's own start comes back beside its items: when this read is
      // tail-bounded the surviving window no longer holds the conversation's
      // first record, and the lane's duration would be measured from wherever
      // the window happens to open.
      const { items, startedAt } = await loadSidecarChain(ref, {
        maxBytes: this.sidecarMaxBytes,
      });
      if (this.disposed) return;

      const previous = subagents.get(ref.toolUseId);
      if (items.length === 0 && previous !== undefined && previous.items.length > 0) {
        // Unreadable or deleted between the stat above and this read: leave
        // the rendered lane as it stood rather than wiping it to empty. The
        // fingerprint is not recorded either, so the next pass retries
        // instead of caching this miss as "unchanged".
        continue;
      }

      const source: SubagentSource = {
        toolUseId: ref.toolUseId,
        agentId: ref.agentId,
        agentType: ref.agentType ?? 'agent',
        description: ref.description ?? '',
        items,
      };
      if (ref.model !== undefined) source.model = ref.model;
      if (startedAt !== undefined) source.startedAt = startedAt;
      this.sidecarFingerprints.set(ref.agentId, signature);

      const reducer = this.reducer;
      if (reducer === undefined) {
        subagents.set(ref.toolUseId, source);
        continue;
      }
      for (const item of reducer.attachSubagent(ref.toolUseId, source)) {
        for (const l of this.listeners) l.onReplace(item);
      }
    }

    if (this.disposed) return;
    // A sidecar that disappeared leaves its rendered lane alone; only the
    // fingerprint goes, so a file returning under the same name is re-read.
    for (const agentId of [...this.sidecarFingerprints.keys()]) {
      if (!seen.has(agentId)) this.sidecarFingerprints.delete(agentId);
    }
  }

  subscribe(events: FeedEvents): () => void {
    this.listeners.add(events);
    return () => {
      this.listeners.delete(events);
    };
  }

  async drain(source?: WatchTrigger): Promise<void> {
    if (this.draining) {
      this.drainQueued = true;
      this.queuedSource = source;
      return;
    }
    this.draining = true;
    let current = source;
    try {
      do {
        this.drainQueued = false;
        await this.drainOnce(current);
        current = this.queuedSource;
      } while (this.drainQueued);
    } finally {
      this.draining = false;
    }
  }

  /** D4 latency trace for an appended user item; no-op unless tracing is on. */
  private async traceUserItem(itemId: string, source: WatchTrigger | undefined): Promise<void> {
    if (!latencyTraceEnabled()) return;
    const wall = Date.now();
    const fileMtimeMs = await stat(this.transcriptPath).then((s) => s.mtimeMs, () => undefined);
    traceFeedUserItem({ feed: this.transcriptPath, itemId, source, fileMtimeMs, drainWall: wall });
  }

  private async drainOnce(source: WatchTrigger | undefined): Promise<void> {
    const reader = this.reader;
    const reducer = this.reducer;
    if (reader === undefined || reducer === undefined) return;
    const { lines } = await reader.read();
    let sawTitleMarker = false;
    for (const text of lines) {
      const parsed = parseLine(text);
      if (parsed === null) continue;
      if (parsed.kind === 'marker' && TITLE_MARKER_TYPES.has(parsed.line.type)) {
        sawTitleMarker = true;
        continue;
      }
      if (!isRecordLine(parsed)) continue;
      const { appended, updated } = reducer.feed(parsed);
      for (const item of appended) {
        if (item.kind === 'user') {
          this.traceUserItem(item.id, source).catch((error: unknown) => {
            log('warn', `latency trace failed: ${describeError(error)}`);
          });
        }
        for (const l of this.listeners) l.onAppend(item);
      }
      for (const item of updated) {
        for (const l of this.listeners) l.onReplace(item);
      }
    }
    if (sawTitleMarker) this.onTitleMarker?.();
  }

  /**
   * Stop watching and drop the reduced state.
   *
   * The reducer goes with it deliberately: it holds the spent inline-image
   * budget, so keeping it would let a feed that is started again serve a
   * snapshot whose images are already elided by a previous subscription's
   * spend, with no way for the user to get them back.
   */
  dispose(): void {
    // Set first, synchronously, so a reloadChangedSidecars already in flight
    // sees it on its next disposed check and stops writing into state this
    // call is about to clear — a race that otherwise poisons sidecarFingerprints
    // for a feed restarted right after.
    this.disposed = true;
    this.stopWatching?.();
    this.stopWatching = undefined;
    this.stopWatchingSidecars?.();
    this.stopWatchingSidecars = undefined;
    if (this.sidecarPollTimer !== undefined) {
      clearInterval(this.sidecarPollTimer);
      this.sidecarPollTimer = undefined;
    }
    if (this.sidecarDebounceTimer !== undefined) {
      clearTimeout(this.sidecarDebounceTimer);
      this.sidecarDebounceTimer = undefined;
    }
    if (this.sidecarMaxWaitTimer !== undefined) {
      clearTimeout(this.sidecarMaxWaitTimer);
      this.sidecarMaxWaitTimer = undefined;
    }
    this.sidecarFingerprints.clear();
    this.listeners.clear();
    this.reducer = undefined;
    this.reader = undefined;
    this.subagents = undefined;
    this.startOffset = undefined;
  }
}
