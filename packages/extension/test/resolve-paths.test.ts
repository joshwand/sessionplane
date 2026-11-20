import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MAX_RESOLVE_PATHS, resolveProjectPaths } from '../src/resolve-paths.js';

let base: string;
let root: string;
let outside: string;

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'resolve-paths-')));
  root = join(base, 'project');
  outside = join(base, 'outside');
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(outside);
  writeFileSync(join(root, 'src', 'a.ts'), 'a');
  writeFileSync(join(outside, 'secret.txt'), 's');
});

afterEach(() => rmSync(base, { recursive: true, force: true }));

describe('resolveProjectPaths', () => {
  it('resolves relative and absolute hits', async () => {
    const abs = join(root, 'src', 'a.ts');
    expect(await resolveProjectPaths(root, ['src/a.ts', abs])).toEqual({ 'src/a.ts': abs, [abs]: abs });
  });

  it('omits nonexistent paths and directories', async () => {
    expect(await resolveProjectPaths(root, ['src/missing.ts', 'src', root])).toEqual({});
  });

  it('omits paths outside the root, including ../ escapes', async () => {
    const abs = join(outside, 'secret.txt');
    expect(await resolveProjectPaths(root, [abs, '../outside/secret.txt'])).toEqual({});
  });

  it('omits a symlink inside the root that points outside', async () => {
    symlinkSync(outside, join(root, 'link'));
    symlinkSync(join(outside, 'secret.txt'), join(root, 'file-link'));
    expect(await resolveProjectPaths(root, ['link/secret.txt', 'file-link'])).toEqual({});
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
});
