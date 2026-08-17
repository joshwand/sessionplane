import esbuild from 'esbuild';
import { copyFileSync, cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';

const watch = process.argv.includes('--watch');

// Ship the daemon bundle inside the extension so one artifact installs everything.
const daemonBundle = new URL('../daemon/dist/daemon.js', import.meta.url).pathname;
if (existsSync(daemonBundle)) {
  mkdirSync('dist', { recursive: true });
  // .mjs so node treats the ESM bundle correctly regardless of package type.
  copyFileSync(daemonBundle, 'dist/daemon.mjs');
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
// than a fixed file list, since the chunk names carry content hashes; the
// previous copy is cleared first so a renamed chunk leaves nothing stale
// behind for the webviews to load.
const webviewDist = new URL('../webview/dist/', import.meta.url).pathname;
if (existsSync(webviewDist)) {
  rmSync('dist/webview', { recursive: true, force: true });
  mkdirSync('dist/webview', { recursive: true });
  cpSync(webviewDist, 'dist/webview', { recursive: true });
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
} else {
  await ctx.rebuild();
  await ctx.dispose();
}
