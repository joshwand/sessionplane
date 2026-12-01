#!/usr/bin/env node
// Generates THIRD_PARTY_NOTICES.md from the source maps of the bundles that
// ship in the VSIX: every node_modules package that contributes a source file
// to extension.js, daemon.mjs, job-supervisor.mjs or the webview scripts is
// listed with the license text installed alongside it. Run after `pnpm build`.
//
//   node scripts/third-party-notices.mjs                # writes <repo>/THIRD_PARTY_NOTICES.md
//   node scripts/third-party-notices.mjs --copy-to-extension
//                                                       # also copies it into packages/extension
//
// Fails if a source map is missing or a bundled package has no license file.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = path.join(REPO_ROOT, 'THIRD_PARTY_NOTICES.md');
const EXTENSION_COPY = path.join(REPO_ROOT, 'packages/extension/THIRD_PARTY_NOTICES.md');

/** Source maps of single-file bundles that ship in the VSIX. */
const BUNDLE_MAPS = [
  'packages/extension/dist/extension.js.map',
  'packages/daemon/dist/daemon.js.map',
  'packages/daemon/dist/job-supervisor.js.map',
];
/** Directory whose *.map files cover the webview scripts and shared chunks. */
const WEBVIEW_MAP_DIR = 'packages/webview/dist';

const SDK_NAME = '@anthropic-ai/claude-agent-sdk';
const LICENSE_FILE = /^(licen[sc]e|copying)/i;
const PNPM_SOURCE = /node_modules\/\.pnpm\/[^/]+\/node_modules\/((?:@[^/]+\/)?[^/]+)\//;

const SDK_SECTION = `## ${SDK_NAME}

Anthropic's Claude Agent SDK is proprietary software, not open source. Its
\`package.json\` declares \`SEE LICENSE IN README.md\`, and its license file
states:

> (c) Anthropic PBC. All rights reserved. Use is subject to the Legal Agreements
> outlined here: https://code.claude.com/docs/en/legal-and-compliance.

Its README further directs users to Anthropic's Commercial Terms of Service
(https://www.anthropic.com/legal/commercial-terms) and Privacy Policy
(https://www.anthropic.com/legal/privacy). Package home:
https://github.com/anthropics/claude-agent-sdk-typescript. The MIT license of
SessionPlane does not apply to this package.
`;

function fail(message) {
  console.error(`third-party-notices: ${message}`);
  process.exit(1);
}

function mapFiles() {
  const files = BUNDLE_MAPS.map((rel) => path.join(REPO_ROOT, rel));
  const webviewDir = path.join(REPO_ROOT, WEBVIEW_MAP_DIR);
  if (!fs.existsSync(webviewDir)) fail(`${WEBVIEW_MAP_DIR} not found; run pnpm build first`);
  for (const name of fs.readdirSync(webviewDir)) {
    if (name.endsWith('.map')) files.push(path.join(webviewDir, name));
  }
  for (const file of files) {
    if (!fs.existsSync(file)) fail(`missing source map ${path.relative(REPO_ROOT, file)}; run pnpm build first`);
  }
  return files;
}

/** Map of package root directory to package name for every bundled package. */
function bundledPackageRoots(files) {
  const roots = new Map();
  for (const file of files) {
    const map = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const source of map.sources) {
      const match = source.match(PNPM_SOURCE);
      if (!match) continue;
      const abs = path.resolve(path.dirname(file), source);
      const marker = `/node_modules/${match[1]}/`;
      roots.set(abs.slice(0, abs.lastIndexOf(marker) + marker.length - 1), match[1]);
    }
  }
  return roots;
}

function describePackage(root, name) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const licenseFile = fs.readdirSync(root).find((f) => LICENSE_FILE.test(f));
  if (!licenseFile) fail(`bundled package ${name}@${pkg.version} has no license file in ${root}`);
  const declared = pkg.license ?? (Array.isArray(pkg.licenses) ? pkg.licenses.map((l) => l.type).join(' OR ') : undefined);
  const text = fs.readFileSync(path.join(root, licenseFile), 'utf8').trim();
  if (!text) fail(`bundled package ${name}@${pkg.version} has an empty license file`);
  return { name, version: pkg.version, declared, text };
}

function render(packages) {
  const lines = [];
  lines.push(`# Third-party notices

The SessionPlane VSIX bundles the third-party packages listed below into
\`dist/extension.js\`, \`dist/daemon.mjs\`, \`dist/job-supervisor.mjs\` and the
\`dist/webview\` scripts. SessionPlane itself is licensed under the MIT License (see
\`LICENSE\`).

The list was derived from the source maps that the build emits for those
bundles: every \`node_modules\` package that contributes at least one source
file to a shipped bundle is listed, including transitive runtime dependencies.
Licenses and copyright lines are copied from each package's installed license
file and \`package.json\`. Packages that appear in a build only as development
tooling (TypeScript, Vite, esbuild, test runners) are not shipped and are not
listed.

## Summary

| Package | Version | License |
| --- | --- | --- |`);
  for (const p of packages) {
    let license = p.declared;
    if (p.name === SDK_NAME) license = 'Proprietary (see below)';
    else if (!license) license = 'see license text below (package.json declares none)';
    lines.push(`| ${p.name} | ${p.version} | ${license} |`);
  }
  lines.push('', SDK_SECTION, '## License texts', '', `The full license text shipped with each package follows. Packages whose license
text is identical share one entry.
`);
  const groups = new Map();
  for (const p of packages) {
    if (p.name === SDK_NAME) continue;
    if (!groups.has(p.text)) groups.set(p.text, []);
    groups.get(p.text).push(`${p.name}@${p.version}`);
  }
  for (const [text, names] of groups) {
    lines.push(`### ${names.join(', ')}\n`, '```text', text, '```\n');
  }
  return lines.join('\n');
}

const roots = bundledPackageRoots(mapFiles());
if (roots.size === 0) fail('no bundled node_modules packages found in the source maps');
const packages = [...roots].map(([root, name]) => describePackage(root, name));
packages.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version, undefined, { numeric: true }));
if (!packages.some((p) => p.name === SDK_NAME)) {
  console.warn(`third-party-notices: ${SDK_NAME} is not in the bundle; its section is still emitted`);
}

const output = render(packages);
fs.writeFileSync(OUTPUT, output);
console.log(`wrote ${path.relative(REPO_ROOT, OUTPUT)} (${packages.length} packages)`);
if (process.argv.includes('--copy-to-extension')) {
  fs.copyFileSync(OUTPUT, EXTENSION_COPY);
  console.log(`copied to ${path.relative(REPO_ROOT, EXTENSION_COPY)}`);
}
