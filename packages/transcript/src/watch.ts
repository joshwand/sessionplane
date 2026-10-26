// Small fs.watch wrapper with polling fallback. macOS fs.watch is reliable for
// same-volume writes, but network/Dropbox paths can miss events, so a slow
// poll backstops it.

import { watch, type FSWatcher } from 'node:fs';
import { stat } from 'node:fs/promises';

export interface FileWatchOptions {
  /** Poll interval backstop in ms. */
  pollMs?: number;
  /** Debounce for coalescing bursts of events, ms. */
  debounceMs?: number;
}

/** What caused an onChange callback: an fs.watch event or the poll backstop. */
export type WatchTrigger = 'watch' | 'poll';

const DEFAULT_POLL_MS = 5000;
const DEFAULT_DEBOUNCE_MS = 50;

/**
 * Watch a single file (or directory) and invoke onChange, debounced.
 * Returns a dispose function. Never throws on watcher failures — polling
 * carries on regardless.
 */
export function watchPath(
  path: string,
  onChange: (source: WatchTrigger) => void,
  options: FileWatchOptions = {},
): () => void {
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;

  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  const fire = (source: WatchTrigger): void => {
    if (disposed) return;
    if (debounceTimer !== undefined) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      if (!disposed) onChange(source);
    }, debounceMs);
  };

  let watcher: FSWatcher | undefined;
  try {
    watcher = watch(path, { persistent: false }, () => fire('watch'));
    watcher.on('error', () => {
      watcher?.close();
      watcher = undefined;
    });
  } catch {
    // Path may not exist yet; polling below handles appearance.
  }

  let lastMtime = 0;
  let lastSize = -1;
  const poll = setInterval(() => {
    void stat(path).then(
      (s) => {
        if (s.mtimeMs !== lastMtime || s.size !== lastSize) {
          lastMtime = s.mtimeMs;
          lastSize = s.size;
          fire('poll');
        }
      },
      () => {
        // File missing: nothing to do until it appears.
      },
    );
  }, pollMs);
  poll.unref?.();

  return () => {
    disposed = true;
    if (debounceTimer !== undefined) clearTimeout(debounceTimer);
    clearInterval(poll);
    watcher?.close();
  };
}
