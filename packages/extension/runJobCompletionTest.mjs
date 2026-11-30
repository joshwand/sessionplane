// Opt-in real provider check. It never reads or modifies the production daemon.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { runTests } from '@vscode/test-electron';

const fakeCodex = process.env.SESSIONPLANE_COMPLETION_FAKE_CODEX === '1';
if (process.env.SESSIONPLANE_LIVE !== '1' && !fakeCodex) throw new Error('Refusing provider use: run SESSIONPLANE_LIVE=1 node packages/extension/runJobCompletionTest.mjs');
const extensionRoot = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(extensionRoot, '../..');
const daemon = join(repositoryRoot, 'packages', 'daemon', 'dist', 'daemon.js');
const fakeCodexExecutable = join(repositoryRoot, 'packages', 'daemon', 'test', 'fixtures', 'fake-codex-app-server.mjs');
await access(daemon, constants.R_OK).catch(() => { throw new Error(`Missing ${daemon}; build the reviewed daemon first.`); });
await access(join(extensionRoot, 'dist', 'webview'), constants.R_OK).catch(() => { throw new Error(`Missing ${join(extensionRoot, 'dist', 'webview')}; build the reviewed webview first.`); });
if (fakeCodex) await access(fakeCodexExecutable, constants.R_OK);
const root = await mkdtemp(join(tmpdir(), 'sessionplane-job-completion-'));
const fixtureExtension = join(root, 'extension'); const home = join(root, 'sessionplane-home'); let child;
let supervisorTools;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function cleanupSupervisors() {
  const jobs = join(home, 'jobs');
  const entries = await readdir(jobs, { withFileTypes: true }).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const errors = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      const descriptor = join(jobs, entry.name, 'supervisor.json');
      const raw = JSON.parse(await readFile(descriptor, 'utf8'));
      // Validate the private descriptor, owner binding and process identity
      // before using its authenticated endpoint or signalling any process.
      const connection = await supervisorTools.JobSupervisorConnection.fromDescriptor(descriptor);
      let status = await connection.stop({ force: true });
      const terminal = () => ['exited', 'stopped', 'failed'].includes(status.state);
      const deadline = Date.now() + 10_000;
      while (!terminal() && Date.now() < deadline) { await pause(50); status = await connection.status(); }
      if (!terminal()) throw new Error('supervisor child did not terminate');
      if (!await supervisorTools.signalVerifiedGroup(raw.supervisor, 'SIGTERM')) throw new Error('supervisor signal identity could not be verified');
      const exitDeadline = Date.now() + 5_000;
      let identity = await supervisorTools.verifyProcessIdentity(raw.supervisor);
      while ((identity === 'matched' || identity === 'unavailable') && Date.now() < exitDeadline) { await pause(50); identity = await supervisorTools.verifyProcessIdentity(raw.supervisor); }
      if (identity !== 'absent' && identity !== 'mismatched') throw new Error(`supervisor exit could not be verified (${identity})`);
    } catch (cause) {
      errors.push(new Error(`fixture supervisor cleanup failed for ${entry.name}`, { cause }));
    }
  }
  if (errors.length) throw new AggregateError(errors, 'fixture supervisor cleanup failed');
}
async function waitForDaemon() {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try { const info = JSON.parse(await readFile(join(home, 'daemon.json'), 'utf8')); if ((await fetch(`http://127.0.0.1:${info.port}/healthz`)).ok) return; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('fixture daemon did not become healthy');
}
try {
  const cleanupBundle = join(root, 'supervisor-cleanup.cjs');
  await build({ entryPoints: [join(repositoryRoot, 'packages', 'daemon', 'src', 'job-supervisor.ts')], outfile: cleanupBundle, bundle: true, platform: 'node', format: 'cjs' });
  supervisorTools = (await import(pathToFileURL(cleanupBundle).href)).default;
  await mkdir(fixtureExtension, { recursive: true });
  await writeFile(join(fixtureExtension, 'package.json'), JSON.stringify({ name: 'sessionplane-job-completion-test', publisher: 'joshwand', version: '0.0.1', engines: { vscode: '^1.95.0' }, main: './suite.js', contributes: { customEditors: [{ viewType: 'sessionplane.chat', displayName: 'Agent Chat', selector: [{ filenamePattern: '*.sessionplane-session' }, { filenamePattern: 'sessionplane-session:/**' }], priority: 'option' }] } }));
  await build({ entryPoints: [join(extensionRoot, 'src', 'test', 'job-completion-suite.ts')], outfile: join(fixtureExtension, 'suite.js'), bundle: true, platform: 'node', format: 'cjs', external: ['vscode'] });
  child = spawn(process.execPath, [daemon], { cwd: repositoryRoot, env: { ...process.env, SESSIONPLANE_HOME: home, SESSIONPLANE_DETACHED_JOBS: '1', ...(fakeCodex ? { SESSIONPLANE_CODEX_HOME: join(root, 'codex'), CODEX_HOME: join(root, 'codex'), SESSIONPLANE_FAKE_CODEX_ROOT: join(root, 'fake-codex'), SESSIONPLANE_CODEX_EXECUTABLE: fakeCodexExecutable, SESSIONPLANE_FAKE_CODEX_TURN_MODE: 'auto' } : {}) }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stderr.on('data', (chunk) => process.stderr.write(`[completion-daemon] ${chunk}`)); await waitForDaemon();
  delete process.env.ELECTRON_RUN_AS_NODE;
  await runTests({ vscodeExecutablePath: process.env.VSCODE_EXECUTABLE, extensionDevelopmentPath: fixtureExtension, extensionTestsPath: join(fixtureExtension, 'suite.js'), extensionTestsEnv: { ...(fakeCodex ? { SESSIONPLANE_COMPLETION_FAKE_CODEX: '1' } : { SESSIONPLANE_LIVE: '1' }), SESSIONPLANE_COMPLETION_HOME: home, SESSIONPLANE_COMPLETION_DAEMON: daemon, SESSIONPLANE_COMPLETION_EXTENSION_ROOT: extensionRoot, SESSIONPLANE_COMPLETION_NODE: process.execPath }, launchArgs: ['--user-data-dir', join(root, 'data'), '--extensions-dir', join(root, 'extensions'), '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--disable-extensions'] });
} finally {
  const errors = [];
  if (child !== undefined && child.exitCode === null && child.signalCode === null) {
    let timer;
    try {
      const exited = once(child, 'exit');
      child.kill('SIGTERM');
      await Promise.race([exited, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('fixture daemon did not exit after SIGTERM')), 10_000); })]);
    } catch (error) { errors.push(error); }
    finally { clearTimeout(timer); }
  }
  try { await cleanupSupervisors(); } catch (error) { errors.push(error); }
  if (errors.length) throw new AggregateError(errors, `Fixture cleanup failed; preserved evidence at ${root}`);
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
