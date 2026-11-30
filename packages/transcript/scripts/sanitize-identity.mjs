// Replaces personal identifiers (home paths, project names, e-mail addresses,
// third-party names, cloud account ids) in text with neutral placeholders.
//
// The rules are private and live outside the repository, in the format read by
// `git filter-repo --replace-text`, so history rewriting and fixture scrubbing
// share one file. Location: $SESSIONPLANE_IDENTITY_RULES, defaulting to
// ~/.config/sessionplane/identity-rules.txt. See identity-rules.example.txt for the
// format. Rules apply in file order. A missing file is an error.
//
// Imported by scrub-fixture.mjs; also usable in place on committed fixtures:
//
//   node sanitize-identity.mjs <file.jsonl>...

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const RULES_ENV_VAR = 'SESSIONPLANE_IDENTITY_RULES';
export const DEFAULT_RULES_PATH = join(homedir(), '.config', 'vsagent', 'identity-rules.txt');
const DEFAULT_REPLACEMENT = '***REMOVED***';
const REPLACEMENT_SEPARATOR = '==>';
const REGEX_PREFIX = 'regex:';
const LITERAL_PREFIX = 'literal:';

export function identityRulesPath() {
  return process.env[RULES_ENV_VAR] || DEFAULT_RULES_PATH;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function parseIdentityRules(content) {
  const rules = [];
  for (const line of content.split('\n')) {
    if (line.trim().length === 0) continue;
    const separatorAt = line.indexOf(REPLACEMENT_SEPARATOR);
    const spec = separatorAt === -1 ? line : line.slice(0, separatorAt);
    const replacement = separatorAt === -1 ? DEFAULT_REPLACEMENT : line.slice(separatorAt + REPLACEMENT_SEPARATOR.length);
    let source;
    if (spec.startsWith(REGEX_PREFIX)) source = spec.slice(REGEX_PREFIX.length);
    else if (spec.startsWith(LITERAL_PREFIX)) source = escapeRegExp(spec.slice(LITERAL_PREFIX.length));
    else source = escapeRegExp(spec);
    rules.push([new RegExp(source, 'g'), replacement.replace(/\$/g, '$$$$')]);
  }
  return rules;
}

export function loadIdentityRules(path = identityRulesPath()) {
  if (!existsSync(path)) {
    throw new Error(
      `identity rules file not found: ${path}. Create it (see identity-rules.example.txt) or set ${RULES_ENV_VAR}.`,
    );
  }
  return parseIdentityRules(readFileSync(path, 'utf8'));
}

export function sanitizeIdentity(text, rules = loadIdentityRules()) {
  let out = text;
  for (const [pattern, replacement] of rules) out = out.replace(pattern, replacement);
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const rules = loadIdentityRules();
  for (const file of process.argv.slice(2)) {
    writeFileSync(file, sanitizeIdentity(readFileSync(file, 'utf8'), rules));
  }
}
