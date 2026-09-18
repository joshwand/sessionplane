import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { WEBVIEW_DIST_DIR } from '../src/webview-html.js';

// .vscodeignore is an allowlist read by `vsce package`/`vsce ls`, not by the
// extension at runtime, so nothing else exercises it. A webview build that
// adds an entry, a chunk, or an asset extension can silently stop shipping
// unless this file's patterns keep up. These tests parse .vscodeignore and
// replay vsce's own inclusion algorithm against the real build output, so a
// mismatch between what the build emits and what the allowlist admits fails
// here instead of surfacing as a blank webview in a packaged VSIX.

const EXTENSION_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const VSCODEIGNORE_PATH = join(EXTENSION_ROOT, '.vscodeignore');

// vsce (packages/vsce/src/package.ts, `collectFiles`) turns .vscodeignore
// into two pattern lists — plain lines ("ignore") and "!"-prefixed lines
// ("negate") — and keeps a file only if it fails every ignore pattern or
// matches any negate pattern, negate always winning regardless of line
// order. Reproducing that split (rather than approximating with .gitignore
// semantics) is what makes this test trust the same rules `vsce ls` applies.
function parseVscodeIgnore(contents: string): { ignore: string[]; negate: string[] } {
  const lines = contents
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));

  const ignore: string[] = [];
  const negate: string[] = [];
  for (const line of lines) {
    if (line.startsWith('!')) {
      negate.push(line.slice(1));
    } else {
      ignore.push(line);
    }
  }
  return { ignore, negate };
}

// Minimal glob-to-RegExp for the pattern vocabulary .vscodeignore actually
// uses here: "**" as a path-spanning wildcard, "*" within a path segment,
// and literal path segments. This mirrors minimatch's handling of those two
// tokens without pulling in a matcher, and is deliberately narrow — it is
// not a general-purpose glob implementation.
function globToRegExp(pattern: string): RegExp {
  let source = '';
  for (let i = 0; i < pattern.length; ) {
    if (pattern.startsWith('**/', i)) {
      // "**/" spans zero or more whole path segments, including none — the
      // segment boundary it owns is optional too, so "dir/**/*.js" matches
      // "dir/file.js" as well as "dir/a/b/file.js".
      source += '(?:.*/)?';
      i += 3;
    } else if (pattern.startsWith('**', i)) {
      source += '.*';
      i += 2;
    } else if (pattern[i] === '*') {
      source += '[^/]*';
      i += 1;
    } else {
      source += pattern[i].replace(/[.+^${}()|[\]\\]/g, '\\$&');
      i += 1;
    }
  }
  return new RegExp(`^${source}$`);
}

function matchesAny(patterns: string[], filePath: string): boolean {
  return patterns.some((pattern) => globToRegExp(pattern).test(filePath));
}

// Same inclusion rule as vsce's `collectFiles`: a file survives packaging if
// it does not match any ignore pattern, or it matches a negate pattern
// (negate always wins).
function isPackaged(ignore: string[], negate: string[], filePath: string): boolean {
  return !matchesAny(ignore, filePath) || matchesAny(negate, filePath);
}

function listFilesRecursively(dir: string, root: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFilesRecursively(fullPath, root));
    } else {
      files.push(relative(root, fullPath).split('\\').join('/'));
    }
  }
  return files;
}

describe('.vscodeignore admits the webview build vsce would actually package', () => {
  const distDir = join(EXTENSION_ROOT, WEBVIEW_DIST_DIR);

  it('finds a built webview dist to check against', () => {
    expect(existsSync(distDir), `${distDir} is missing — run the extension build`).toBe(true);
  });

  const { ignore, negate } = parseVscodeIgnore(readFileSync(VSCODEIGNORE_PATH, 'utf8'));
  const webviewFiles = existsSync(distDir) ? listFilesRecursively(distDir, EXTENSION_ROOT) : [];

  it('sees a non-empty webview dist to assert against', () => {
    expect(webviewFiles.length).toBeGreaterThan(0);
  });

  for (const filePath of webviewFiles) {
    const packaged = isPackaged(ignore, negate, filePath);
    if (filePath.endsWith('.map')) {
      // Deliberate choice: source maps are dev-only artifacts the webview
      // never loads at runtime (there is no devtools attached to a VS Code
      // webview in production), so they are excluded to keep the VSIX lean,
      // matching how dist/extension.js.map and dist/daemon.mjs.map are
      // already left out of the allowlist.
      it(`excludes source map ${filePath}`, () => {
        expect(packaged).toBe(false);
      });
    } else {
      it(`packages ${filePath}`, () => {
        expect(packaged).toBe(true);
      });
    }
  }

  // Names are asserted structurally (prefix/extension) rather than pinned to
  // exact filenames, because the shared chunk's name is content-hashed and
  // changes on every build that touches shared code.
  it('packages all three entry bundles and their stylesheets', () => {
    const packagedFiles = webviewFiles.filter((f) => isPackaged(ignore, negate, f));
    for (const name of [
      'dist/webview/main.js', 'dist/webview/main.css',
      'dist/webview/sidebar.js', 'dist/webview/sidebar.css',
      'dist/webview/settings.js', 'dist/webview/settings.css',
    ]) {
      expect(packagedFiles).toContain(name);
    }
  });

  it('packages the shared hashed chunk the entries import', () => {
    const packagedFiles = webviewFiles.filter((f) => isPackaged(ignore, negate, f));
    const hasChunk = packagedFiles.some((f) => /^dist\/webview\/chunk-.+\.js$/.test(f));
    expect(hasChunk, `expected a packaged dist/webview/chunk-*.js among: ${packagedFiles.join(', ')}`).toBe(true);
  });
});
