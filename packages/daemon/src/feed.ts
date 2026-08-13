// SessionFeed: one per subscribed session. Serves a snapshot (tail window for
// big files, full chain for small ones) and then streams appended/updated
// ChatItems as the transcript grows on disk.

import { stat } from 'node:fs/promises';

import type { ChatItem } from '@vsagent/protocol';
import {
  ChainReducer,
  JsonlTailReader,
  activeChain,
  buildTree,
  isRecordLine,
  loadSubagents,
  parseLine,
  readTailWindow,
  snapWindowToTurnStart,
  streamParsedLines,
  watchPath,
  type ParsedLine,
  type SubagentSource,
} from '@vsagent/transcript';

const FULL_LOAD_LIMIT_BYTES = 8 * 1024 * 1024;
export const TAIL_SNAPSHOT_LINES = 500;

/** Positive-integer env override, for tests that force windowed read paths. */
export function envInt(name: string): number | undefined {
  const raw = process.env[name];
  if (raw === undefined) return undefined;
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

export interface SessionFeedOptions {
  /** Transcripts larger than this get a tail-window snapshot instead of a full load. */
  fullLoadLimitBytes?: number;
  /** Minimum line count of a tail-window snapshot. */
  tailSnapshotLines?: number;
}

export interface FeedEvents {
  onAppend(item: ChatItem): void;
  onReplace(item: ChatItem): void;
}

export class SessionFeed {
  private reducer: ChainReducer | undefined;
  private reader: JsonlTailReader | undefined;
  private stopWatching: (() => void) | undefined;
  private draining = false;
  private drainQueued = false;
  private readonly listeners = new Set<FeedEvents>();
  private readonly fullLoadLimitBytes: number;
  private readonly tailSnapshotLines: number;
  /** Reduced subagent conversations, cached for backward paging. */
  private subagents: Map<string, SubagentSource> | undefined;
  /** Byte offset where the tail-window snapshot begins; undefined when fully loaded. */
  private startOffset: number | undefined;

  constructor(
    readonly transcriptPath: string,
    options: SessionFeedOptions = {},
  ) {
    this.fullLoadLimitBytes =
      options.fullLoadLimitBytes ?? envInt('VSAGENT_FULL_LOAD_LIMIT_BYTES') ?? FULL_LOAD_LIMIT_BYTES;
    this.tailSnapshotLines =
      options.tailSnapshotLines ?? envInt('VSAGENT_TAIL_SNAPSHOT_LINES') ?? TAIL_SNAPSHOT_LINES;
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

    const subagents = await loadSubagents(this.transcriptPath);
    this.subagents = subagents;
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
    this.stopWatching = watchPath(this.transcriptPath, () => void this.drain());
    return reducer.items;
  }

  subscribe(events: FeedEvents): () => void {
    this.listeners.add(events);
    return () => {
      this.listeners.delete(events);
    };
  }

  async drain(): Promise<void> {
    if (this.draining) {
      this.drainQueued = true;
      return;
    }
    this.draining = true;
    try {
      do {
        this.drainQueued = false;
        await this.drainOnce();
      } while (this.drainQueued);
    } finally {
      this.draining = false;
    }
  }

  private async drainOnce(): Promise<void> {
    const reader = this.reader;
    const reducer = this.reducer;
    if (reader === undefined || reducer === undefined) return;
    const { lines } = await reader.read();
    for (const text of lines) {
      const parsed = parseLine(text);
      if (parsed === null || !isRecordLine(parsed)) continue;
      const { appended, updated } = reducer.feed(parsed);
      for (const item of appended) {
        for (const l of this.listeners) l.onAppend(item);
      }
      for (const item of updated) {
        for (const l of this.listeners) l.onReplace(item);
      }
    }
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
    this.stopWatching?.();
    this.stopWatching = undefined;
    this.listeners.clear();
    this.reducer = undefined;
    this.reader = undefined;
    this.subagents = undefined;
    this.startOffset = undefined;
  }
}
