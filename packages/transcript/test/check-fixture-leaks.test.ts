import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Built at runtime so the literal never appears in source, where history scrubbing rewrites addresses.
const FAKE_EMAIL = ['x', 'corp.test'].join('@');

const script = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'check-fixture-leaks.mjs');

let root: string;
let rulesPath: string;

function run(paths: string[], rules = rulesPath) {
  return spawnSync(process.execPath, [script, ...paths], {
    encoding: 'utf8',
    env: { ...process.env, SESSIONPLANE_IDENTITY_RULES: rules },
  });
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'leak-check-'));
  rulesPath = join(root, 'rules.txt');
  writeFileSync(rulesPath, 'literal:Acme Widgets==>Project A\nregex:zebra-[0-9]+\nregex:[a-z]+@example\\.com==>user@example.invalid\n');
  mkdirSync(join(root, 'clean'));
  mkdirSync(join(root, 'dirty'));
  writeFileSync(
    join(root, 'clean', 'a.jsonl'),
    '{"cwd":"/Users/dev/proj","mail":"user@example.invalid","d":"-Users-dev-work-vsagent--claude-worktrees-x","o":"-Users-dev-work-other-project /Users/dev/work/vsagent/src"}\n',
  );
  writeFileSync(
    join(root, 'dirty', 'b.jsonl'),
    [
      '{"ok":1}',
      '{"t":"about Acme Widgets"}',
      '{"cwd":"/Users/someone/proj"}',
      JSON.stringify({ mail: FAKE_EMAIL }),
      '{"d":"-home-someone-proj"} zebra-42',
    ].join('\n') + '\n',
  );
  writeFileSync(join(root, 'clean', 'c.jsonl'), '{"mail":"user@example.invalid"}\n');
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('check-fixture-leaks', () => {
  it('passes clean fixtures', () => {
    const r = run([join(root, 'clean')]);
    expect(r.status).toBe(0);
  });

  it('reports rule numbers, check names and lines without matched text', () => {
    const r = run([join(root, 'dirty')]);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('b.jsonl: rule 1: line 2');
    expect(r.stdout).toContain('b.jsonl: rule 2: line 5');
    expect(r.stdout).toContain('b.jsonl: home-path: line 3');
    expect(r.stdout).toContain('b.jsonl: email: line 4');
    expect(r.stdout).toContain('b.jsonl: project-dir: line 5');
    expect(r.stdout).not.toMatch(/Acme|someone|corp\.test|zebra/);
  });

  it('flags other projects in mangled directories and work paths, line numbers only', () => {
    const dir = join(root, 'otherproj');
    mkdirSync(dir);
    writeFileSync(
      join(dir, 'o.jsonl'),
      [
        '{"ok":"/Users/dev/work/vsagent/x -Users-dev-work-other-project"}',
        '{"d":"-Users-dev-work-fakeproj-two"}',
        '{"p":"/Users/dev/work/fakeproj/src"}',
        '{"d":"-Users-dev-fakeproj"}',
      ].join('\n') + '\n',
    );
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('o.jsonl: other-project-dir: line 2, 3, 4');
    expect(r.stdout).not.toContain('fakeproj');
  });

  it('fails loudly when the rules file is missing', () => {
    const missing = join(root, 'nope.txt');
    const r = run([join(root, 'clean')], missing);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain(missing);
  });

  it('flags truncated fragments of the running user name in home paths', () => {
    const owner = userInfo().username;
    const fragment = owner.slice(0, 1);
    const frag = join(root, 'frag');
    mkdirSync(frag);
    writeFileSync(
      join(frag, 'f.jsonl'),
      [
        '{"ok":"/Users/dev/x -Users-dev-Drop"}',
        `{"p":"/Users/${fragment}"}`,
        `{"p":"/tmp/-Users-${fragment}-Dropbox"}`,
        `{"p":"/Users/${owner}"}`,
      ].join('\n') + '\n',
    );
    const r = run([frag]);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('f.jsonl: username-fragment: line 2, 3, 4');
    expect(r.stdout).not.toContain(owner);
  });
});
