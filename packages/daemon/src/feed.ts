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
  loadSubagents,
  parseLine,
  readTailWindow,
  streamParsedLines,
  watchPath,
  type ParsedLine,
  type RecordLine,
} from '@vsagent/transcript';

const FULL_LOAD_LIMIT_BYTES = 8 * 1024 * 1024;
const TAIL_SNAPSHOT_LINES = 500;

export interface FeedEvents {
  onAppend(item: ChatItem): void;
  onReplace(item: ChatItem): void;
}

function isRecord(parsed: ParsedLine): parsed is RecordLine {
  return (
    parsed.kind === 'assistant' ||
    parsed.kind === 'user' ||
    parsed.kind === 'attachment' ||
    parsed.kind === 'progress' ||
    parsed.kind === 'system'
  );
}

export class SessionFeed {
  private reducer: ChainReducer | undefined;
  private reader: JsonlTailReader | undefined;
  private stopWatching: (() => void) | undefined;
  private draining = false;
  private drainQueued = false;
  private readonly listeners = new Set<FeedEvents>();

  constructor(readonly transcriptPath: string) {}

  get listenerCount(): number {
    return this.listeners.size;
  }

  /** Load the snapshot and begin watching. Idempotent across subscribers. */
  async start(): Promise<ChatItem[]> {
    if (this.reducer !== undefined) return this.reducer.items;

    const subagents = await loadSubagents(this.transcriptPath);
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
    } else if (fileSize > FULL_LOAD_LIMIT_BYTES) {
      // Huge file: reduce a recent window in file order. Within a recent
      // window, file order matches the active chain in practice.
      const window = await readTailWindow(this.transcriptPath, TAIL_SNAPSHOT_LINES);
      for (const text of window.lines) {
        const parsed = parseLine(text);
        if (parsed !== null && isRecord(parsed)) reducer.feed(parsed);
      }
      tailOffset = window.endOffset;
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
      if (parsed === null || !isRecord(parsed)) continue;
      const { appended, updated } = reducer.feed(parsed);
      for (const item of appended) {
        for (const l of this.listeners) l.onAppend(item);
      }
      for (const item of updated) {
        for (const l of this.listeners) l.onReplace(item);
      }
    }
  }

  dispose(): void {
    this.stopWatching?.();
    this.stopWatching = undefined;
    this.listeners.clear();
  }
}
