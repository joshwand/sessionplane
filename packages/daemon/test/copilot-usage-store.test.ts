import { mkdtemp, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  COPILOT_USAGE_SAVE_DEBOUNCE_MS,
  CopilotUsageStore,
  copilotUsageStorePath,
  loadCopilotUsageStore,
  saveCopilotUsageStore,
} from '../src/copilot-usage-store.js';
import type { DaemonEnv } from '../src/env.js';

let dir: string;
let path: string;

const usage = (over = {}) => ({
  credits: 1,
  requests: 2,
  inputTokens: 3,
  outputTokens: 4,
  cacheReadTokens: 5,
  cacheCreationTokens: 6,
  ...over,
});

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'copilot-usage-'));
  path = join(dir, 'copilot-usage.json');
});
afterEach(async () => {
  vi.useRealTimers();
  await rm(dir, { recursive: true, force: true });
});

describe('copilot usage store', () => {
  it('derives the path from the state dir', () => {
    expect(copilotUsageStorePath({ stateDir: '/x' } as DaemonEnv)).toBe('/x/copilot-usage.json');
  });

  it('round trips', async () => {
    await saveCopilotUsageStore(path, new Map([['s1', usage()]]));
    expect(await loadCopilotUsageStore(path)).toEqual(new Map([['s1', usage()]]));
  });

  it('treats missing and corrupt files as empty', async () => {
    expect((await loadCopilotUsageStore(path)).size).toBe(0);
    await writeFile(path, '{not json');
    expect((await loadCopilotUsageStore(path)).size).toBe(0);
    await writeFile(path, '[1,2]');
    expect((await loadCopilotUsageStore(path)).size).toBe(0);
  });

  it('drops invalid entries', async () => {
    await writeFile(
      path,
      JSON.stringify({
        good: usage(),
        neg: usage({ credits: -1 }),
        str: usage({ requests: '3' }),
        missing: { credits: 1 },
        nul: null,
      }),
    );
    expect([...(await loadCopilotUsageStore(path)).keys()]).toEqual(['good']);
  });

  it('accumulates deltas and returns copies', () => {
    const store = new CopilotUsageStore(path);
    store.add('s', { credits: 1.5, requests: 1, inputTokens: 10 });
    const total = store.add('s', { credits: 0.5, requests: 1, outputTokens: 7, inputTokens: -5 });
    expect(total).toEqual(
      usage({ credits: 2, requests: 2, inputTokens: 10, outputTokens: 7, cacheReadTokens: 0, cacheCreationTokens: 0 }),
    );
    total.credits = 99;
    expect(store.get('s')?.credits).toBe(2);
    expect(store.get('other')).toBeUndefined();
  });

  it('deletes sessions and persists the deletion', async () => {
    const store = new CopilotUsageStore(path);
    store.add('a', { requests: 1 });
    store.add('b', { requests: 1 });
    await store.flush();
    expect(store.delete('a')).toBe(true);
    expect(store.delete('a')).toBe(false);
    await store.flush();
    expect([...(await loadCopilotUsageStore(path)).keys()]).toEqual(['b']);
  });

  it('coalesces writes within the debounce window', async () => {
    const store = new CopilotUsageStore(path);
    vi.useFakeTimers();
    for (let i = 0; i < 5; i++) store.add('s', { requests: 1 });
    await vi.advanceTimersByTimeAsync(COPILOT_USAGE_SAVE_DEBOUNCE_MS - 1);
    await expect(readFile(path, 'utf8')).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(1);
    vi.useRealTimers();
    await store.flush();
    expect((await loadCopilotUsageStore(path)).get('s')?.requests).toBe(5);
  });

  it('flush writes immediately and leaves no temp files', async () => {
    const store = new CopilotUsageStore(path);
    store.add('s', { requests: 2 });
    await store.flush();
    expect((await loadCopilotUsageStore(path)).get('s')?.requests).toBe(2);
    expect(await readdir(dir)).toEqual(['copilot-usage.json']);
  });

  it('serializes saves so a newer snapshot is never overwritten by an older one', async () => {
    const store = new CopilotUsageStore(path, 0);
    store.add('s', { requests: 1 });
    const first = store.flush();
    store.add('s', { requests: 1 });
    const second = store.flush();
    store.add('s', { requests: 1 });
    await Promise.all([first, second, store.flush()]);
    expect((await loadCopilotUsageStore(path)).get('s')?.requests).toBe(3);
  });

  it('reloads from disk', async () => {
    const a = new CopilotUsageStore(path);
    a.add('s', { credits: 2 });
    await a.flush();
    const b = new CopilotUsageStore(path);
    await b.load();
    expect(b.get('s')?.credits).toBe(2);
  });
});
