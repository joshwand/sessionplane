import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MAX_RESOLVE_PATHS, resolveProjectPaths } from '../src/resolve-paths.js';

let base: string;
let root: string;
let outside: string;
let home: string;

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'resolve-paths-')));
  root = join(base, 'project');
  outside = join(base, 'outside');
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(outside);
  home = join(base, 'home');
  mkdirSync(join(home, 'docs'), { recursive: true });
  writeFileSync(join(home, 'docs', 'cv.pdf'), 'p');
  writeFileSync(join(root, 'src', 'a.ts'), 'a');
  writeFileSync(join(outside, 'secret.txt'), 's');
});

afterEach(() => rmSync(base, { recursive: true, force: true }));

describe('resolveProjectPaths', () => {
  it('resolves relative and absolute hits', async () => {
    const abs = join(root, 'src', 'a.ts');
    expect(await resolveProjectPaths(root, ['src/a.ts', abs], home)).toEqual({ 'src/a.ts': abs, [abs]: abs });
  });

  it('omits nonexistent paths', async () => {
    expect(await resolveProjectPaths(root, ['src/missing.ts', 'src/missing'], home)).toEqual({});
  });

  it('resolves existing directories inside the root or home', async () => {
    expect(await resolveProjectPaths(root, ['src', root, '~/docs'], home)).toEqual({
      src: join(root, 'src'),
      [root]: root,
      '~/docs': join(home, 'docs'),
    });
  });

  it('omits directories outside the root and home', async () => {
    expect(await resolveProjectPaths(root, [outside, '../outside'], home)).toEqual({});
  });

  it('omits paths outside the root, including ../ escapes', async () => {
    const abs = join(outside, 'secret.txt');
    expect(await resolveProjectPaths(root, [abs, '../outside/secret.txt'], home)).toEqual({});
  });

  it('omits a symlink inside the root that points outside', async () => {
    symlinkSync(outside, join(root, 'link'));
    symlinkSync(join(outside, 'secret.txt'), join(root, 'file-link'));
    expect(await resolveProjectPaths(root, ['link/secret.txt', 'file-link'], home)).toEqual({});
  });

  it('omits network paths', async () => {
    expect(await resolveProjectPaths(root, ['\\\\host\\share\\a.ts', '//host/share/a.ts', 'https://x/a.ts'])).toEqual({});
  });

  it('checks at most MAX_RESOLVE_PATHS candidates', async () => {
    const candidates = Array.from({ length: MAX_RESOLVE_PATHS }, (_, i) => `missing-${i}`);
    candidates.push('src/a.ts');
    expect(await resolveProjectPaths(root, candidates)).toEqual({});
  });

  it('returns undefined when the root is unknown or missing', async () => {
    expect(await resolveProjectPaths(undefined, ['src/a.ts'])).toBeUndefined();
    expect(await resolveProjectPaths(join(base, 'nope'), ['src/a.ts'])).toBeUndefined();
    expect(await resolveProjectPaths('', ['src/a.ts'])).toBeUndefined();
  });

  it('expands ~ and ~/ to the home directory', async () => {
    const abs = join(home, 'docs', 'cv.pdf');
    expect(await resolveProjectPaths(root, ['~/docs/cv.pdf'], home)).toEqual({ '~/docs/cv.pdf': abs });
    expect(await resolveProjectPaths(root, ['~'], home)).toEqual({ '~': home });
    expect(await resolveProjectPaths(root, ['~nobody/docs'], home)).toEqual({});
  });

  it('accepts a file under home that is outside the root', async () => {
    const abs = join(home, 'docs', 'cv.pdf');
    expect(await resolveProjectPaths(root, [abs], home)).toEqual({ [abs]: abs });
  });

  it('rejects a file outside both the root and home', async () => {
    const abs = join(outside, 'secret.txt');
    expect(await resolveProjectPaths(root, [abs, '~/../outside/secret.txt'], home)).toEqual({});
  });

  it('rejects a symlink in home that points outside both', async () => {
    symlinkSync(join(outside, 'secret.txt'), join(home, 'leak'));
    symlinkSync(outside, join(home, 'leakdir'));
    expect(await resolveProjectPaths(root, ['~/leak', '~/leakdir/secret.txt'], home)).toEqual({});
  });

  it('does not expand ~user paths', async () => {
    mkdirSync(join(root, '~other'));
    writeFileSync(join(root, '~other', 'x'), 'x');
    expect(await resolveProjectPaths(root, ['~other/x'], home)).toEqual({});
  });

  it('falls back to root-only containment when home is unreadable', async () => {
    const missingHome = join(base, 'no-home');
    const abs = join(home, 'docs', 'cv.pdf');
    expect(await resolveProjectPaths(root, [abs, 'src/a.ts'], missingHome)).toEqual({
      'src/a.ts': join(root, 'src', 'a.ts'),
    });
  });
});
