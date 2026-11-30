#!/usr/bin/env node
// Detects private content left in committed test fixtures.
//
// Applies every rule of the private identity rules file (see sanitize-identity.mjs;
// $SESSIONPLANE_IDENTITY_RULES, default ~/.config/sessionplane/identity-rules.txt) as a
// detector (a match counts only if applying the rule would change the text), and adds generic checks:
//   home-path     absolute /Users/<name> or /home/<name> other than the placeholder user
//   email         e-mail addresses outside example.invalid and example.com
//   username-fragment  /Users/<x> or -Users-<x> where <x> is a prefix of the running
//                 user's login name (from os.userInfo()) other than the placeholder user
//   project-dir   mangled ~/.claude/projects directory names (-Users-<name>-...)
//                 other than the placeholder user
//   other-project-dir  project name in a mangled project directory (-Users-dev-work-<name>,
//                 -Users-dev-<name>) or a /Users/dev/work/<name> path, other than vsagent
//                 (and vsagent-/vsagent-- worktree forms) and the other-project placeholder
//
// Output lists, per file, the rule number (1-based among non-blank rule lines) or
// check name and the line numbers. Matched text is never printed. Line 0 means the
// file path itself matched. Exit status is 1 on any finding, 2 when the rules file
// is missing or unreadable.
//
// Usage: node check-fixture-leaks.mjs [path...]   (default: ../test/fixtures)
//        pnpm --filter @sessionplane/transcript run check:fixtures
// Scrub a transcript into a fixture (including sidecar meta files) with
// scrub-fixture.mjs.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { userInfo } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isOwnProjectName, MANGLED_PROJECT_DIR, OTHER_PROJECT_PLACEHOLDER, WORK_PROJECT_PATH } from './scrub-fixture.mjs';
import { identityRulesPath, loadIdentityRules } from './sanitize-identity.mjs';

const PLACEHOLDER_USER = 'dev';
const ALLOWED_EMAIL_DOMAINS = new Set(['example.invalid', 'example.com']);
const DEFAULT_FIXTURES_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'test', 'fixtures');

const HOME_PATH = /\/(?:Users|home)\/([A-Za-z0-9_.-]+)/g;
const EMAIL = /[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;
const PROJECT_DIR = /-(?:Users|home)-([A-Za-z0-9_]+)-/g;

const FRAGMENT_PATH = /(?:\/Users\/|-Users-)([A-Za-z0-9_.]*)/g;

// A truncated home path leaves a prefix of the owner's login name after the
// separator. Longer or unrelated names are covered by the other checks.
export function isUsernameFragment(candidate, username) {
  return (
    username.length > 0 &&
    candidate.length > 0 &&
    candidate !== PLACEHOLDER_USER &&
    username.toLowerCase().startsWith(candidate.toLowerCase())
  );
}

function hasDisallowed(text, pattern, isAllowed) {
  pattern.lastIndex = 0;
  for (const match of text.matchAll(pattern)) {
    if (!isAllowed(match[1])) return true;
  }
  return false;
}

// The bare parent directory name "work" is not a project.
function hasOtherProjectDir(text) {
  for (const pattern of [MANGLED_PROJECT_DIR, WORK_PROJECT_PATH]) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      const name = match[2];
      if (!isOwnProjectName(name) && name !== OTHER_PROJECT_PLACEHOLDER && name !== 'work') return true;
    }
  }
  return false;
}

export function buildChecks(rules, username = userInfo().username) {
  const checks = rules.map(([pattern, replacement], index) => ({
    name: `rule ${index + 1}`,
    // A match counts only when replacing it would change the text; a replacement
    // that matches its own pattern (a placeholder) is not a leak.
    test: (text) => {
      pattern.lastIndex = 0;
      return text.replace(pattern, replacement) !== text;
    },
  }));
  checks.push(
    { name: 'home-path', test: (t) => hasDisallowed(t, HOME_PATH, (u) => u === PLACEHOLDER_USER) },
    { name: 'email', test: (t) => hasDisallowed(t, EMAIL, (d) => ALLOWED_EMAIL_DOMAINS.has(d.toLowerCase())) },
    {
      name: 'username-fragment',
      test: (t) => {
        FRAGMENT_PATH.lastIndex = 0;
        for (const m of t.matchAll(FRAGMENT_PATH)) if (isUsernameFragment(m[1], username)) return true;
        return false;
      },
    },
    { name: 'project-dir', test: (t) => hasDisallowed(t, PROJECT_DIR, (u) => u === PLACEHOLDER_USER) },
    { name: 'other-project-dir', test: hasOtherProjectDir },
  );
  return checks;
}

// Returns [{ file, check, lines }] with no matched text.
export function findLeaks(text, file, checks) {
  const lines = text.split('\n');
  const findings = [];
  for (const check of checks) {
    const hits = [];
    lines.forEach((line, i) => {
      if (check.test(line)) hits.push(i + 1);
    });
    if (hits.length > 0) findings.push({ file, check: check.name, lines: hits });
  }
  return findings;
}

function* walk(path) {
  if (statSync(path).isDirectory()) {
    for (const entry of readdirSync(path).sort()) yield* walk(join(path, entry));
  } else {
    yield path;
  }
}

export function checkPaths(paths, checks, base = process.cwd()) {
  const findings = [];
  for (const root of paths) {
    for (const file of walk(root)) {
      const shown = relative(base, file);
      findings.push(...findLeaks(readFileSync(file, 'utf8'), shown, checks));
      for (const f of findLeaks(shown, shown, checks)) findings.push({ ...f, lines: [0] });
    }
  }
  return findings;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let rules;
  try {
    rules = loadIdentityRules();
  } catch {
    console.error(`identity rules file missing or unreadable: ${identityRulesPath()}`);
    process.exit(2);
  }
  const args = process.argv.slice(2);
  const findings = checkPaths(args.length > 0 ? args : [DEFAULT_FIXTURES_DIR], buildChecks(rules));
  for (const f of findings) console.log(`${f.file}: ${f.check}: line ${f.lines.join(', ')}`);
  console.log(`${findings.length} finding(s)`);
  process.exit(findings.length > 0 ? 1 : 0);
}
