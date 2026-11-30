import { mkdtempSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { watchPath, type WatchTrigger } from '../src/watch.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = (): void => {
      if (predicate()) resolve();
      else if (Date.now() - start > timeoutMs) reject(new Error('timed out'));
      else setTimeout(tick, 10);
    };
    tick();
  });
}

describe('watchPath trigger source', () => {
  it('reports watch for an fs event', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sessionplane-watch-'));
    dirs.push(dir);
    const file = join(dir, 'a.jsonl');
    writeFileSync(file, 'x\n');
    const sources: WatchTrigger[] = [];
    const dispose = watchPath(file, (s) => sources.push(s), { pollMs: 60_000, debounceMs: 10 });
    await new Promise((r) => setTimeout(r, 100));
    appendFileSync(file, 'y\n');
    await waitFor(() => sources.length > 0);
    dispose();
    expect(sources[0]).toBe('watch');
  });

  it('reports poll when only the poll backstop sees the change', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sessionplane-watch-'));
    dirs.push(dir);
    const file = join(dir, 'missing.jsonl');
    const sources: WatchTrigger[] = [];
    // The path does not exist yet, so fs.watch cannot attach; only polling sees it appear.
    const dispose = watchPath(file, (s) => sources.push(s), { pollMs: 20, debounceMs: 5 });
    writeFileSync(file, 'x\n');
    await waitFor(() => sources.length > 0);
    dispose();
    expect(sources[0]).toBe('poll');
  });
});
