import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const RELEASE_SCRIPT = join(REPO_ROOT, 'scripts/release.mjs');
const temporaryRoots: string[] = [];

function git(root: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

function fixture() {
  const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-release-'));
  temporaryRoots.push(fixtureRoot);
  const root = join(fixtureRoot, 'repo');
  const extension = join(root, 'packages/extension');
  const bin = join(fixtureRoot, 'bin');
  const remote = join(fixtureRoot, 'remote.git');
  const log = join(fixtureRoot, 'release.log');
  mkdirSync(extension, { recursive: true });
  mkdirSync(bin);
  mkdirSync(join(root, 'scripts'));
  copyFileSync(RELEASE_SCRIPT, join(root, 'scripts/release.mjs'));
  writeFileSync(join(root, 'package.json'), '{\n  "name": "fixture",\n  "version": "0.3.0"\n}\n');
  writeFileSync(join(extension, 'package.json'), '{\n  "name": "fixture-extension",\n  "version": "0.3.0"\n}\n');
  git(root, 'init', '--initial-branch=main');
  git(root, 'config', 'user.email', 'user@example.invalid');
  git(root, 'config', 'user.name', 'Release test');
  git(root, 'add', '.');
  git(root, 'commit', '-m', 'initial');
  git(root, 'init', '--bare', remote);
  git(root, 'remote', 'add', 'origin', remote);

  writeFileSync(join(bin, 'pnpm'), '#!/bin/sh\nprintf "pnpm:%s\\n" "$1" >> "$RELEASE_LOG"\nif [ "$1" = "$RELEASE_FAIL_COMMAND" ]; then exit 42; fi\n');
  writeFileSync(join(bin, 'git'), '#!/bin/sh\nprintf "git:%s:%s\\n" "$1" "$2" >> "$RELEASE_LOG"\nexec "$RELEASE_REAL_GIT" "$@"\n');
  chmodSync(join(bin, 'pnpm'), 0o755);
  chmodSync(join(bin, 'git'), 0o755);

  return { root, bin, log, remote };
}

function runRelease(f: ReturnType<typeof fixture>, failCommand?: string) {
  return spawnSync(process.execPath, [join(f.root, 'scripts/release.mjs'), 'patch'], {
    cwd: f.root,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${f.bin}:${process.env.PATH}`,
      RELEASE_LOG: f.log,
      RELEASE_FAIL_COMMAND: failCommand ?? '',
      RELEASE_REAL_GIT: execFileSync('which', ['git'], { encoding: 'utf8' }).trim(),
    },
  });
}

function logLines(path: string): string[] {
  try {
    return readFileSync(path, 'utf8').trim().split('\n').filter(Boolean);
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('release script verification gate', () => {
  it.each([
    ['typecheck', ['pnpm:typecheck']],
    ['build', ['pnpm:typecheck', 'pnpm:build']],
    ['test', ['pnpm:typecheck', 'pnpm:build', 'pnpm:test']],
  ])('does not mutate a release repository when %s fails', (failedCheck, expectedChecks) => {
    const f = fixture();
    const beforeRootManifest = readFileSync(join(f.root, 'package.json'), 'utf8');
    const beforeExtensionManifest = readFileSync(join(f.root, 'packages/extension/package.json'), 'utf8');
    const beforeHead = git(f.root, 'rev-parse', 'HEAD');

    const result = runRelease(f, failedCheck);

    expect(result.status).not.toBe(0);
    const events = logLines(f.log);
    expect(events.filter((event) => event.startsWith('pnpm:'))).toEqual(expectedChecks);
    expect(events.some((event) => event.startsWith('git:add:'))).toBe(false);
    expect(events.some((event) => event.startsWith('git:commit:'))).toBe(false);
    expect(events.some((event) => event.startsWith('git:tag:v'))).toBe(false);
    expect(events.some((event) => event.startsWith('git:push:'))).toBe(false);
    expect(readFileSync(join(f.root, 'package.json'), 'utf8')).toBe(beforeRootManifest);
    expect(readFileSync(join(f.root, 'packages/extension/package.json'), 'utf8')).toBe(beforeExtensionManifest);
    expect(git(f.root, 'rev-parse', 'HEAD')).toBe(beforeHead);
    expect(git(f.root, 'tag', '--list')).toBe('');
    expect(git(f.remote, 'for-each-ref', '--format=%(refname)', 'refs/tags')).toBe('');
  });

  it('runs every check before versioning, tagging, and pushing', () => {
    const f = fixture();

    const result = runRelease(f);

    expect(result.status, result.stderr).toBe(0);
    const events = logLines(f.log);
    expect(events.filter((event) => event.startsWith('pnpm:'))).toEqual(['pnpm:typecheck', 'pnpm:build', 'pnpm:test']);
    const lastCheck = events.lastIndexOf('pnpm:test');
    for (const action of ['git:add:', 'git:commit:', 'git:tag:v', 'git:push:']) {
      const actionIndex = events.findIndex((event) => event.startsWith(action));
      expect(actionIndex, `${action} ran before checks: ${events.join(', ')}`).toBeGreaterThan(lastCheck);
    }
    expect(JSON.parse(readFileSync(join(f.root, 'package.json'), 'utf8')).version).toBe('0.3.1');
    expect(git(f.root, 'tag', '--list', 'v0.3.1')).toBe('v0.3.1');
    expect(git(f.remote, 'for-each-ref', '--format=%(refname)', 'refs/tags')).toContain('refs/tags/v0.3.1');
  });
});
