import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { isDirectory, pickFromDirectory } from '../src/directory-pick.js';
import { window } from './vscode-stub.js';

const originalShowQuickPick = window.showQuickPick;
let base: string;
let root: string;
let home: string;
let outside: string;

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'directory-pick-')));
  root = join(base, 'project');
  home = join(base, 'home');
  outside = join(base, 'outside');
  mkdirSync(join(root, 'zdir'), { recursive: true });
  mkdirSync(join(root, 'adir'));
  writeFileSync(join(root, 'b.txt'), 'b');
  writeFileSync(join(root, 'a.txt'), 'a');
  writeFileSync(join(root, 'zdir', 'inner.txt'), 'i');
  mkdirSync(home);
  mkdirSync(outside);
  window.warnings.length = 0;
});

afterEach(() => {
  window.showQuickPick = originalShowQuickPick;
  window.warnings.length = 0;
  rmSync(base, { recursive: true, force: true });
});

type Item = { label: string; entryPath: string };

describe('pickFromDirectory', () => {
  it('lists subdirectories first, then files, each sorted by name', async () => {
    let offered: Item[] = [];
    window.showQuickPick = (async (items: Item[]) => {
      offered = items;
      return undefined;
    }) as never;
    await pickFromDirectory(root, { root, homeDir: home, openFile: async () => undefined });
    expect(offered.map((i) => i.label)).toEqual(['$(folder) adir/', '$(folder) zdir/', '$(file) a.txt', '$(file) b.txt']);
  });

  it('descends into a picked subdirectory and opens a picked file', async () => {
    const opened: string[] = [];
    const titles: string[] = [];
    window.showQuickPick = (async (items: Item[], options: { title: string }) => {
      titles.push(options.title);
      return items.find((i) => i.label.endsWith('zdir/')) ?? items.find((i) => i.label.endsWith('inner.txt'));
    }) as never;
    await pickFromDirectory(root, { root, homeDir: home, openFile: async (p) => void opened.push(p) });
    expect(titles).toEqual([root, join(root, 'zdir')]);
    expect(opened).toEqual([join(root, 'zdir', 'inner.txt')]);
  });

  it('refuses a directory outside the root and home without offering a pick', async () => {
    let called = false;
    window.showQuickPick = (async () => {
      called = true;
      return undefined;
    }) as never;
    await pickFromDirectory(outside, { root, homeDir: home, openFile: async () => undefined });
    expect(called).toBe(false);
    expect(window.warnings).toHaveLength(1);
  });

  it('shows an empty directory as an empty pick', async () => {
    let offered: Item[] | undefined;
    window.showQuickPick = (async (items: Item[]) => {
      offered = items;
      return undefined;
    }) as never;
    await pickFromDirectory(home, { root, homeDir: home, openFile: async () => undefined });
    expect(offered).toEqual([]);
  });
});

describe('isDirectory', () => {
  it('distinguishes directories, files, and missing paths', async () => {
    expect(await isDirectory(root)).toBe(true);
    expect(await isDirectory(join(root, 'a.txt'))).toBe(false);
    expect(await isDirectory(join(root, 'nope'))).toBe(false);
  });
});
