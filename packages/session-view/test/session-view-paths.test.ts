// The path shims session-view.ts uses in place of node:path's basename and
// sep. A webview bundle has no node builtins, so these are hand-written, and
// they are what decides which project a session groups under and whether the
// workspace scope claims it. Both the POSIX and the Windows syntax are
// exercised: the daemon reports paths in the host's syntax, not the renderer's.

import { describe, expect, it } from 'vitest';

import { isUnderRoot, pathBasename } from '../src/session-view.js';

describe('pathBasename', () => {
  it('takes the final segment of a POSIX path', () => {
    expect(pathBasename('/repos/alpha')).toBe('alpha');
    expect(pathBasename('alpha')).toBe('alpha');
  });

  it('ignores trailing separators', () => {
    expect(pathBasename('/repos/alpha/')).toBe('alpha');
    expect(pathBasename('/repos/alpha///')).toBe('alpha');
    expect(pathBasename('C:\\repos\\alpha\\')).toBe('alpha');
  });

  it('reports a root path as itself, so a project heading is never blank', () => {
    // node:path answers '' here; a nameless heading is worse than a literal root.
    expect(pathBasename('/')).toBe('/');
    expect(pathBasename('///')).toBe('///');
    expect(pathBasename('C:\\')).toBe('C:\\');
    expect(pathBasename('C:/')).toBe('C:/');
  });

  it('takes the final segment of a drive-letter path', () => {
    expect(pathBasename('C:\\repos\\alpha')).toBe('alpha');
    expect(pathBasename('c:\\alpha')).toBe('alpha');
  });

  it('takes the share or folder off a UNC path', () => {
    expect(pathBasename('\\\\server\\share')).toBe('share');
    expect(pathBasename('\\\\server\\share\\alpha')).toBe('alpha');
  });

  it('honours both separators in a Windows-shaped path', () => {
    expect(pathBasename('C:\\repos/alpha')).toBe('alpha');
    expect(pathBasename('C:/repos\\alpha')).toBe('alpha');
  });

  it('treats a backslash in a POSIX path as part of the name, not a separator', () => {
    // `foo\bar` is a legal single directory name on macOS and Linux.
    expect(pathBasename('/repos/foo\\bar')).toBe('foo\\bar');
    expect(pathBasename('/repos/a\\b/c')).toBe('c');
  });

  it('answers the empty string for the empty string', () => {
    expect(pathBasename('')).toBe('');
  });
});

describe('isUnderRoot', () => {
  it('counts the root itself as under the root', () => {
    expect(isUnderRoot('/repos/alpha', '/repos/alpha')).toBe(true);
    expect(isUnderRoot('C:\\repos', 'C:\\repos')).toBe(true);
  });

  it('counts a descendant as under the root', () => {
    expect(isUnderRoot('/repos/alpha/src/index.ts', '/repos/alpha')).toBe(true);
    expect(isUnderRoot('C:\\repos\\alpha\\src', 'C:\\repos\\alpha')).toBe(true);
    expect(isUnderRoot('\\\\server\\share\\alpha', '\\\\server\\share')).toBe(true);
  });

  it('ignores trailing separators on the root', () => {
    expect(isUnderRoot('/repos/alpha/src', '/repos/alpha/')).toBe(true);
    expect(isUnderRoot('C:\\repos\\alpha\\src', 'C:\\repos\\alpha\\')).toBe(true);
  });

  it('does not mistake a name prefix for a parent', () => {
    expect(isUnderRoot('/repos/barbaz', '/repos/bar')).toBe(false);
    expect(isUnderRoot('/foo/barbaz', '/foo/bar')).toBe(false);
    expect(isUnderRoot('C:\\repos\\barbaz', 'C:\\repos\\bar')).toBe(false);
  });

  it('honours both separators in a Windows-shaped path', () => {
    expect(isUnderRoot('C:\\repos/alpha', 'C:\\repos')).toBe(true);
    expect(isUnderRoot('C:/repos\\alpha', 'C:/repos')).toBe(true);
  });

  it('does not let a backslash in a POSIX name claim a sibling directory', () => {
    expect(isUnderRoot('/repos/a\\b', '/repos/a')).toBe(false);
  });

  it('treats the filesystem root as the parent of everything under it', () => {
    expect(isUnderRoot('/repos/alpha', '/')).toBe(true);
    expect(isUnderRoot('/', '/')).toBe(true);
  });

  it('claims any absolute POSIX path for an empty root', () => {
    expect(isUnderRoot('/repos/alpha', '')).toBe(true);
    expect(isUnderRoot('repos/alpha', '')).toBe(false);
  });
});
