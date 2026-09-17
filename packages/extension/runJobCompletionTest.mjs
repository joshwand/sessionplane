// Opt-in real provider check. It never reads or modifies the production daemon.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { runTests } from '@vscode/test-electron';

const fakeCodex = process.env.VSAGENT_COMPLETION_FAKE_CODEX === '1';
if (process.env.VSAGENT_LIVE !== '1' && !fakeCodex) throw new Error('Refusing provider use: run VSAGENT_LIVE=1 node packages/extension/runJobCompletionTest.mjs');
const extensionRoot = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(extensionRoot, '../..');
const daemon = join(repositoryRoot, 'packages', 'daemon', 'dist', 'daemon.js');
const fakeCodexExecutable = join(repositoryRoot, 'packages', 'daemon', 'test', 'fixtures', 'fake-codex-app-server.mjs');
await access(daemon, constants.R_OK).catch(() => { throw new Error(`Missing ${daemon}; build the reviewed daemon first.`); });
await access(join(extensionRoot, 'dist', 'webview'), constants.R_OK).catch(() => { throw new Error(`Missing ${join(extensionRoot, 'dist', 'webview')}; build the reviewed webview first.`); });
if (fakeCodex) await access(fakeCodexExecutable, constants.R_OK);
const root = await mkdtemp(join(tmpdir(), 'vsagent-job-completion-'));
const fixtureExtension = join(root, 'extension'); const home = join(root, 'vsagent-home'); let child;
async function waitForDaemon() {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try { const info = JSON.parse(await readFile(join(home, 'daemon.json'), 'utf8')); if ((await fetch(`http://127.0.0.1:${info.port}/healthz`)).ok) return; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('fixture daemon did not become healthy');
}
try {
  await mkdir(fixtureExtension, { recursive: true });
  await writeFile(join(fixtureExtension, 'package.json'), JSON.stringify({ name: 'vsagent-job-completion-test', publisher: 'joshwand', version: '0.0.1', engines: { vscode: '^1.95.0' }, main: './suite.js', contributes: { customEditors: [{ viewType: 'vsagent.chat', displayName: 'Agent Chat', selector: [{ filenamePattern: '*.vsagent-session' }], priority: 'option' }] } }));
  await build({ entryPoints: [join(extensionRoot, 'src', 'test', 'job-completion-suite.ts')], outfile: join(fixtureExtension, 'suite.js'), bundle: true, platform: 'node', format: 'cjs', external: ['vscode'] });
  child = spawn(process.execPath, [daemon], { cwd: repositoryRoot, env: { ...process.env, VSAGENT_HOME: home, VSAGENT_DETACHED_JOBS: '1', ...(fakeCodex ? { VSAGENT_CODEX_HOME: join(root, 'codex'), CODEX_HOME: join(root, 'codex'), VSAGENT_FAKE_CODEX_ROOT: join(root, 'fake-codex'), VSAGENT_CODEX_EXECUTABLE: fakeCodexExecutable, VSAGENT_FAKE_CODEX_TURN_MODE: 'auto' } : {}) }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stderr.on('data', (chunk) => process.stderr.write(`[completion-daemon] ${chunk}`)); await waitForDaemon();
  delete process.env.ELECTRON_RUN_AS_NODE;
  await runTests({ vscodeExecutablePath: process.env.VSCODE_EXECUTABLE, extensionDevelopmentPath: fixtureExtension, extensionTestsPath: join(fixtureExtension, 'suite.js'), extensionTestsEnv: { ...(fakeCodex ? { VSAGENT_COMPLETION_FAKE_CODEX: '1' } : { VSAGENT_LIVE: '1' }), VSAGENT_COMPLETION_HOME: home, VSAGENT_COMPLETION_DAEMON: daemon, VSAGENT_COMPLETION_EXTENSION_ROOT: extensionRoot, VSAGENT_COMPLETION_NODE: process.execPath }, launchArgs: ['--user-data-dir', join(root, 'data'), '--extensions-dir', join(root, 'extensions'), '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--disable-extensions'] });
} finally {
  if (child !== undefined && child.exitCode === null && child.signalCode === null) {
    child.kill('SIGTERM');
    await Promise.race([once(child, 'exit'), new Promise((_, reject) => setTimeout(() => reject(new Error('fixture daemon did not exit after SIGTERM')), 10_000))]);
  }
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
