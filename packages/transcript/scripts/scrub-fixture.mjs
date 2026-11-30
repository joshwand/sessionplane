#!/usr/bin/env node
// Generate a redacted test fixture from a real ~/.claude transcript.
// Preserves structure (types, uuids, ids, timestamps, paths, tool names,
// usage numbers) while shortening and hashing free-text content so fixtures
// are safe to commit. Also copies + scrubs subagent sidecars.
//
// Sidecar *.meta.json files get the same string truncation and identity
// sanitizing; identifier-like fields (STRUCTURAL_META_KEYS) are kept intact.
//
// Usage: node scrub-fixture.mjs <transcript.jsonl> <output-dir> [fixture-name]
//
// Check committed fixtures for leftover private content with
// check-fixture-leaks.mjs (`pnpm --filter @sessionplane/transcript run check:fixtures`).

import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadIdentityRules, sanitizeIdentity } from './sanitize-identity.mjs';

const CONTENT_KEYS = new Set([
  'text',
  'thinking',
  'summary',
  'stdout',
  'stderr',
  'display',
  'lastPrompt',
  'snippet',
]);
const KEEP_SHORT_LIMIT = 96;

// Project directory names other than this repo's identify other projects. The
// identity rules only replace the home-path prefix, so the project-name part of a
// mangled ~/.claude/projects directory name (-Users-dev-work-<name>, -Users-dev-<name>)
// and of a /Users/dev/work/<name> path is replaced here with a placeholder.
export const OTHER_PROJECT_PLACEHOLDER = 'other-project';
export const OWN_PROJECT_NAME = 'vsagent';
// Capture 1: the prefix kept as is; capture 2: the project name.
export const MANGLED_PROJECT_DIR = /(-Users-dev-(?:work-)?)([A-Za-z0-9_.-]+)/g;
export const WORK_PROJECT_PATH = /(\/Users\/dev\/work\/)([A-Za-z0-9_.-]+)/g;
// A bare "work" is the parent directory itself, not a project name.
const NON_PROJECT_NAMES = new Set(['work', OTHER_PROJECT_PLACEHOLDER]);

// This repo and its worktrees (vsagent-<x>, vsagent--<x>) keep their names.
export function isOwnProjectName(name) {
  return name === OWN_PROJECT_NAME || name.startsWith(`${OWN_PROJECT_NAME}-`);
}

export function replaceOtherProjectNames(text) {
  const replace = (match, prefix, name) =>
    isOwnProjectName(name) || NON_PROJECT_NAMES.has(name) ? match : prefix + OTHER_PROJECT_PLACEHOLDER;
  return text.replace(MANGLED_PROJECT_DIR, replace).replace(WORK_PROJECT_PATH, replace);
}

function scrubString(value, keepPrefix) {
  if (value.length <= keepPrefix) return value;
  const hash = createHash('sha256').update(value).digest('hex').slice(0, 8);
  return `${value.slice(0, keepPrefix)}…[scrubbed len=${value.length} sha=${hash}]`;
}

// Identity rules run on the full string before truncation so that a truncated
// fragment of a home path or name cannot escape a rule that needs the whole token.
export function scrubValue(value, key, rules) {
  if (typeof value === 'string') {
    value = replaceOtherProjectNames(sanitizeIdentity(value, rules));
    if (key === 'signature') return '[scrubbed-signature]';
    if (key !== undefined && CONTENT_KEYS.has(key)) return scrubString(value, 48);
    // content can be a plain string body on user lines
    if (key === 'content') return scrubString(value, 48);
    if (key === 'command') return scrubString(value, KEEP_SHORT_LIMIT);
    return scrubString(value, 160);
  }
  if (Array.isArray(value)) return value.map((v) => scrubValue(v, key, rules));
  if (typeof value === 'object' && value !== null) {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = scrubValue(v, k, rules);
    return out;
  }
  return value;
}

// Meta fields the transcript reader and tests depend on; copied unchanged.
const STRUCTURAL_META_KEYS = new Set(['agentId', 'agentType', 'toolUseId', 'model', 'permissionMode', 'spawnDepth']);

export function scrubMeta(meta, rules = loadIdentityRules()) {
  const out = {};
  for (const [k, v] of Object.entries(meta)) {
    out[k] = STRUCTURAL_META_KEYS.has(k) ? v : scrubValue(v, k, rules);
  }
  return out;
}

export function scrubMetaText(text, rules = loadIdentityRules()) {
  return replaceOtherProjectNames(sanitizeIdentity(JSON.stringify(scrubMeta(JSON.parse(text), rules)) + '\n', rules));
}

function scrubJsonl(inputPath, outputPath, rules = loadIdentityRules()) {
  const lines = readFileSync(inputPath, 'utf8').split('\n');
  const out = [];
  for (const line of lines) {
    if (line.trim().length === 0) continue;
    try {
      out.push(JSON.stringify(scrubValue(JSON.parse(line), undefined, rules)));
    } catch {
      out.push(line.slice(0, 200)); // keep malformed lines malformed
    }
  }
  writeFileSync(outputPath, replaceOtherProjectNames(sanitizeIdentity(out.join('\n') + '\n', rules)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , input, outputDir, fixtureName] = process.argv;
  if (!input || !outputDir) {
    console.error('usage: scrub-fixture.mjs <transcript.jsonl> <output-dir> [fixture-name]');
    process.exit(1);
  }

  const sessionId = basename(input, '.jsonl');
  const name = fixtureName ?? sessionId;
  mkdirSync(outputDir, { recursive: true });
  scrubJsonl(input, join(outputDir, `${name}.jsonl`));

  const subagentsDir = join(dirname(input), sessionId, 'subagents');
  if (existsSync(subagentsDir)) {
    const outSub = join(outputDir, name, 'subagents');
    mkdirSync(outSub, { recursive: true });
    for (const entry of readdirSync(subagentsDir)) {
      const src = join(subagentsDir, entry);
      if (entry.endsWith('.meta.json')) writeFileSync(join(outSub, entry), scrubMetaText(readFileSync(src, 'utf8')));
      else if (entry.endsWith('.jsonl')) scrubJsonl(src, join(outSub, entry));
    }
  }
  console.log(`fixture written: ${join(outputDir, `${name}.jsonl`)}`);
}
