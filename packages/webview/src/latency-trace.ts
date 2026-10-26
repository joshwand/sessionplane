// Opt-in Enter-to-visible latency bookkeeping for the webview hop. Marks are
// wall-clock milliseconds keyed by the composer's clientMessageId. The class
// holds no timers or DOM access: callers pass the timestamps in.

/** Mark names recorded by the webview. */
export type WebviewMark = 'W0' | 'W1' | 'W2' | 'W3' | 'Wq';

/** Entries kept at once; the oldest is dropped past this, so a message that never echoes cannot leak. */
export const MAX_TRACKED_MESSAGES = 64;

/** The completed record posted to the host as a `latencyTrace` message. */
export interface LatencyTracePayload {
  id: string;
  marks: Partial<Record<WebviewMark, number>>;
  appendedItemId: string;
}

interface Entry {
  marks: Partial<Record<WebviewMark, number>>;
  appendedItemId?: string;
}

export class LatencyTracer {
  private enabled: boolean;
  private readonly entries = new Map<string, Entry>();

  constructor(enabled = false) {
    this.enabled = enabled;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.entries.clear();
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  /** Drops a message's entry, e.g. when the host refused the send, so it cannot capture a later user append. */
  discard(id: string): void {
    this.entries.delete(id);
  }

  /** Records a mark for a message, creating its entry on first use. Does nothing when tracing is off. */
  mark(id: string, name: WebviewMark, at: number): void {
    if (!this.enabled) return;
    let entry = this.entries.get(id);
    if (entry === undefined) {
      entry = { marks: {} };
      this.entries.set(id, entry);
      if (this.entries.size > MAX_TRACKED_MESSAGES) {
        const oldest = this.entries.keys().next().value;
        if (oldest !== undefined) this.entries.delete(oldest);
      }
    }
    entry.marks[name] = at;
  }

  /**
   * A user item arrived from the host. Correlates it with the earliest message
   * that has been sent (W1) and not yet matched, records W2, and returns that
   * message's id.
   *
   * Temporary best-effort correlation: until the authoritative item id equals
   * the clientMessageId (TASK-13 D3), the first user item after a send is
   * assumed to be that send's echo.
   */
  noteUserAppend(itemId: string, at: number): string | undefined {
    if (!this.enabled) return undefined;
    for (const [id, entry] of this.entries) {
      if (entry.marks.W1 !== undefined && entry.appendedItemId === undefined) {
        entry.appendedItemId = itemId;
        entry.marks.W2 = at;
        return id;
      }
    }
    return undefined;
  }

  /** The correlated row has been painted. Records W3 and returns the payload to post, once. */
  noteRendered(id: string, at: number): LatencyTracePayload | undefined {
    const entry = this.entries.get(id);
    if (!this.enabled || entry === undefined || entry.appendedItemId === undefined) return undefined;
    entry.marks.W3 = at;
    this.entries.delete(id);
    return { id, marks: entry.marks, appendedItemId: entry.appendedItemId };
  }
}
