import esbuild from 'esbuild';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { join } from 'node:path';

const watch = process.argv.includes('--watch');

// Ship the daemon bundle inside the extension so one artifact installs everything.
const daemonBundle = new URL('../daemon/dist/daemon.js', import.meta.url).pathname;
if (existsSync(daemonBundle)) {
  mkdirSync('dist', { recursive: true });
  // .mjs so node treats the ESM bundle correctly regardless of package type.
  copyFileSync(daemonBundle, 'dist/daemon.mjs');
}

const supervisorBundle = new URL('../daemon/dist/job-supervisor.js', import.meta.url).pathname;
if (existsSync(supervisorBundle)) {
  mkdirSync('dist', { recursive: true });
  copyFileSync(supervisorBundle, 'dist/job-supervisor.mjs');
} else if (existsSync('dist/job-supervisor.mjs')) {
  // Avoid shipping a supervisor from a previous daemon build when the current
  // source artifact was cleaned or failed to build.
  rmSync('dist/job-supervisor.mjs');
}

// Build stamp of the bundle above; the extension compares it against the stamp
// the running daemon reports to detect that a rebuild has left a stale daemon.
const daemonBuildSidecar = new URL('../daemon/dist/daemon-build.json', import.meta.url).pathname;
if (existsSync(daemonBuildSidecar)) {
  mkdirSync('dist', { recursive: true });
  copyFileSync(daemonBuildSidecar, 'dist/daemon-build.json');
} else if (existsSync('dist/daemon-build.json')) {
  // No source sidecar for this build (e.g. the daemon package was cleaned):
  // remove any copy left over from a previous build so the extension never
  // reads a stamp describing a bundle it will not actually spawn.
  rmSync('dist/daemon-build.json');
}

// Webview bundles built by the webview package: the chat panel's main.js /
// main.css, the sidebar view's sidebar.js / sidebar.css, and the hashed shared
// chunks the two ES entries import. The whole directory is mirrored rather
// than a fixed file list, since the chunk names carry content hashes.
const webviewDist = new URL('../webview/dist/', import.meta.url).pathname;
const webviewMirror = join('dist', 'webview');
const webviewStaging = join('dist', '.webview-staging');

/** Entry bundles the extension host names directly, one per hosted webview. */
const WEBVIEW_ENTRIES = ['main.js', 'sidebar.js', 'settings.js'];

/** Relative import specifiers in an ES bundle: the hashed shared chunks. */
const RELATIVE_IMPORT = /(?:from|import)\s*["'](\.\/[^"']+)["']/g;

/** How often watch mode re-checks the webview dist for a new build. */
const MIRROR_POLL_MS = 500;

/**
 * True when the webview dist holds a whole build: both entries, and every chunk
 * they import. Root `pnpm watch` runs the packages in parallel, so this
 * directory can be observed mid-write, or emptied entirely by vite's
 * emptyOutDir. Copying a partial build would leave a webview whose entry
 * imports a chunk that is not there, which renders as a blank view.
 */
function webviewDistComplete() {
  if (!existsSync(webviewDist)) return false;
  if (!WEBVIEW_ENTRIES.every((name) => existsSync(join(webviewDist, name)))) return false;
  for (const entry of WEBVIEW_ENTRIES) {
    const source = readFileSync(join(webviewDist, entry), 'utf8');
    for (const match of source.matchAll(RELATIVE_IMPORT)) {
      if (!existsSync(join(webviewDist, match[1]))) return false;
    }
  }
  return true;
}

/**
 * Copies the webview dist next to the extension bundle. The copy is staged and
 * then swapped into place, so the mirror the extension loads from is never
 * itself half-written; the previous copy goes away with the swap, leaving no
 * renamed chunk behind for the webviews to load.
 */
function mirrorWebviewDist() {
  if (!webviewDistComplete()) return false;
  rmSync(webviewStaging, { recursive: true, force: true });
  mkdirSync(webviewStaging, { recursive: true });
  cpSync(webviewDist, webviewStaging, { recursive: true });
  rmSync(webviewMirror, { recursive: true, force: true });
  renameSync(webviewStaging, webviewMirror);
  return true;
}

/** Names, sizes and mtimes of the webview dist: changes when vite rebuilds. */
function webviewDistSignature() {
  if (!existsSync(webviewDist)) return '';
  return readdirSync(webviewDist)
    .sort()
    .map((name) => {
      const stats = statSync(join(webviewDist, name));
      return `${name}:${stats.size}:${stats.mtimeMs}`;
    })
    .join('|');
}

mkdirSync('dist', { recursive: true });
if (!mirrorWebviewDist() && existsSync(webviewDist)) {
  console.warn('webview dist is incomplete; leaving the existing mirror in place');
}

// Test-suite bundle for @vscode/test-electron.
await esbuild.build({
  entryPoints: ['src/test/suite.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  outfile: 'dist/test-suite.js',
  external: ['vscode'],
  sourcemap: true,
});

const ctx = await esbuild.context({
  entryPoints: ['src/extension.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  outfile: 'dist/extension.js',
  external: ['vscode'],
  sourcemap: true,
  logLevel: 'info',
});

if (watch) {
  await ctx.watch();
  // The webview package rebuilds on its own schedule and never triggers an
  // esbuild rebuild, so the mirror is kept current by watching its output
  // rather than by running once at startup.
  let signature = webviewDistSignature();
  setInterval(() => {
    const next = webviewDistSignature();
    if (next === signature) return;
    if (!mirrorWebviewDist()) return;
    signature = next;
    console.log('mirrored webview dist');
  }, MIRROR_POLL_MS);
} else {
  await ctx.rebuild();
  await ctx.dispose();
}
