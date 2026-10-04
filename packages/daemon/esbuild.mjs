import esbuild from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

/** Stamp used when git is unavailable (tarball install, no .git directory). */
const UNKNOWN_SHA = 'unknown';
/** Marker appended to the sha when the working tree has uncommitted changes. */
const DIRTY_SUFFIX = '-dirty';
/** Sidecar the extension copies next to the bundle so it can detect skew. */
const BUILD_SIDECAR = 'dist/daemon-build.json';

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

function gitStamp() {
  try {
    const sha = git(['rev-parse', '--short', 'HEAD']);
    const dirty = git(['status', '--porcelain']).length > 0;
    return `${sha}${dirty ? DIRTY_SUFFIX : ''}`;
  } catch {
    return UNKNOWN_SHA;
  }
}

const gitSha = gitStamp();
const builtAt = Date.now();
// Two builds of the same commit differ: the timestamp is what makes a rebuilt
// bundle detectably newer than the daemon a previous build left running.
const buildId = `${gitSha}.${builtAt}`;

// Single-file bundle: the same artifact ships inside the VSIX and runs
// standalone (node dist/daemon.js) locally or in remote environments.
await esbuild.build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  outfile: 'dist/daemon.js',
  sourcemap: true,
  define: {
    __DAEMON_BUILD_ID__: JSON.stringify(buildId),
  },
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  logLevel: 'info',
});

// Managed jobs survive their initiating daemon. This is deliberately a second
// executable artifact rather than code hidden inside daemon.js.
await esbuild.build({
  entryPoints: ['src/job-supervisor-main.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  outfile: 'dist/job-supervisor.js',
  sourcemap: true,
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  logLevel: 'info',
});

// Per-session runner supervisor: a separate artifact so a runner outlives the daemon.
await esbuild.build({
  entryPoints: ['src/supervisor/runner-supervisor-main.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  outfile: 'dist/runner-supervisor.js',
  sourcemap: true,
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  logLevel: 'info',
});

// Sidecar so a client can read the stamp of the bundle it would spawn without
// parsing or executing it.
mkdirSync('dist', { recursive: true });
writeFileSync(BUILD_SIDECAR, `${JSON.stringify({ buildId, gitSha, builtAt }, null, 2)}\n`);
