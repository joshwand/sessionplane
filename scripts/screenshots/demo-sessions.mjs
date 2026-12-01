#!/usr/bin/env node
// Builds throwaway demo projects and records real `claude -p` sessions for them
// into a scratch HOME, so README screenshots never touch the real ~/.claude.
//
//   node --env-file="$HOME/.apikeys" scripts/screenshots/demo-sessions.mjs [--refresh]
//
// ANTHROPIC_API_KEY is read from the environment and passed only to the child
// processes. A cached session store is reused unless --refresh is given.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  MODEL, SCRATCH_ROOT, CLAUDE_TOOLS, DISALLOWED_TOOLS, PERMISSION_MODE, MAX_TURNS,
  SESSION_TIMEOUT_MS, GIT_IDENTITY, PROJECTS,
} from './demo-projects.mjs';
import { scratchLayout, encodeProjectDir, scanTree } from './demo-sessions-lib.mjs';

const API_KEY_PREFIX = 'sk-ant';
const SKIP_DIRS = ['node_modules'];
const refresh = process.argv.includes('--refresh');
const layout = scratchLayout(process.env.SESSIONPLANE_SHOTS_ROOT || SCRATCH_ROOT);

function childEnv() {
  const env = { ...process.env };
  env.HOME = layout.homeDir;
  env.USERPROFILE = layout.homeDir;
  env.CLAUDE_CONFIG_DIR = layout.claudeDir;
  env.GIT_CONFIG_GLOBAL = '/dev/null';
  env.GIT_CONFIG_SYSTEM = '/dev/null';
  env.GIT_AUTHOR_NAME = env.GIT_COMMITTER_NAME = GIT_IDENTITY.name;
  env.GIT_AUTHOR_EMAIL = env.GIT_COMMITTER_EMAIL = GIT_IDENTITY.email;
  return env;
}

function run(cmd, args, cwd, extra = {}) {
  const res = spawnSync(cmd, args, { cwd, env: childEnv(), encoding: 'utf8', ...extra });
  if (res.status !== 0) {
    throw new Error(`${cmd} ${args[0]} failed in ${cwd} (status ${res.status}): ${(res.stderr || res.stdout || '').slice(0, 500)}`);
  }
  return res.stdout;
}

function projectDir(p) {
  return path.join(layout.projectsDir, p.name);
}

function sessionDirFor(p) {
  const dir = projectDir(p);
  const real = fs.existsSync(dir) ? fs.realpathSync(dir) : dir;
  return path.join(layout.sessionsDir, encodeProjectDir(real));
}

function sessionFiles() {
  const out = [];
  if (!fs.existsSync(layout.sessionsDir)) return out;
  for (const d of fs.readdirSync(layout.sessionsDir)) {
    const dir = path.join(layout.sessionsDir, d);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const f of fs.readdirSync(dir)) if (f.endsWith('.jsonl')) out.push(path.join(dir, f));
  }
  return out.sort();
}

function cacheComplete() {
  return PROJECTS.every((p) => {
    const dir = sessionDirFor(p);
    return fs.existsSync(dir) && fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).length >= p.sessions.length;
  });
}

function createProject(p) {
  const dir = projectDir(p);
  for (const [rel, content] of Object.entries(p.files)) {
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  run('git', ['init', '-q', '-b', 'main'], dir);
  run('git', ['add', '-A'], dir);
  run('git', ['commit', '-q', '-m', 'Initial commit'], dir);
}

function recordSession(p, prompt) {
  const args = ['-p', prompt, '--model', MODEL, '--permission-mode', PERMISSION_MODE,
    '--allowedTools', CLAUDE_TOOLS, '--disallowedTools', DISALLOWED_TOOLS, '--max-turns', MAX_TURNS, '--output-format', 'json'];
  const out = run('claude', args, projectDir(p), { timeout: SESSION_TIMEOUT_MS });
  let sid = 'unknown';
  try { sid = JSON.parse(out).session_id ?? sid; } catch { /* output is informational only */ }
  console.log(`  ${p.name}: session ${sid}`);
}

function privacyCheck() {
  const forbidden = [os.homedir(), os.userInfo().username, API_KEY_PREFIX];
  const findings = scanTree(layout.root, forbidden, SKIP_DIRS);
  if (findings.length) {
    console.error('Privacy check FAILED:');
    for (const f of findings) console.error(`  ${f.file}  (${f.hits.length} forbidden pattern(s) matched)`);
    process.exit(1);
  }
  console.log(`Privacy check passed: no real home path, username or "${API_KEY_PREFIX}" in ${layout.root}`);
}

if (!refresh && cacheComplete()) {
  console.log(`Reusing cached sessions in ${layout.sessionsDir} (pass --refresh to re-record)`);
} else {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error('ANTHROPIC_API_KEY is not set. Run with: node --env-file="$HOME/.apikeys" scripts/screenshots/demo-sessions.mjs');
    process.exit(2);
  }
  fs.rmSync(layout.root, { recursive: true, force: true });
  fs.mkdirSync(layout.claudeDir, { recursive: true });
  console.log(`Recording sessions with model ${MODEL} under ${layout.root}`);
  for (const p of PROJECTS) {
    createProject(p);
    for (const prompt of p.sessions) recordSession(p, prompt);
  }
}

console.log('Session files:');
for (const f of sessionFiles()) console.log(`  ${f}`);
privacyCheck();
