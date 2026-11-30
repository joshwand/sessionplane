// Real Extension Host check of the one-time `vsagent.*` settings import:
//   pnpm --filter sessionplane build && node packages/extension/runLegacySettingsTest.mjs
// Runs the built extension against a throwaway user-data dir, a two-folder
// workspace and a throwaway SESSIONPLANE_HOME, so no real settings, sessions or
// daemon are touched.
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';
import { runTests } from '@vscode/test-electron';

const extensionRoot = dirname(fileURLToPath(import.meta.url));
const root = await mkdtemp(join(tmpdir(), 'sessionplane-legacy-settings-'));
const home = join(root, 'sessionplane-home');
const userDir = join(root, 'data', 'User');
const folderA = join(root, 'folder-a');
const folderB = join(root, 'folder-b');
const workspaceFile = join(root, 'test.code-workspace');
const writeJson = (path, value) => writeFile(path, JSON.stringify(value, null, 2));

try {
  await mkdir(userDir, { recursive: true });
  await mkdir(join(folderA, '.vscode'), { recursive: true });
  await mkdir(join(folderB, '.vscode'), { recursive: true });
  await writeJson(join(userDir, 'settings.json'), {
    'vsagent.providerProfiles': [{ id: 'legacy-user', label: 'Legacy' }],
    'vsagent.envSecrets': ['LEGACY_TOKEN'],
    'vsagent.claude.defaultModel': 'opus',
    'vsagent.defaultPermissionMode': 'acceptEdits',
    'sessionplane.defaultPermissionMode': 'plan',
  });
  await writeJson(join(folderB, '.vscode', 'settings.json'), { 'vsagent.env': { FROM: 'folder' }, 'vsagent.remoteImageHosts': ['folder.example.com'] });
  await writeJson(workspaceFile, {
    folders: [{ path: folderA }, { path: folderB }],
    settings: { 'vsagent.env': { FROM: 'workspace' } },
  });
  const suite = join(root, 'suite.cjs');
  await build({ entryPoints: [join(extensionRoot, 'src', 'test', 'legacy-settings-suite.ts')], outfile: suite, bundle: true, platform: 'node', format: 'cjs', external: ['vscode'] });
  delete process.env.ELECTRON_RUN_AS_NODE;
  process.env.SESSIONPLANE_HOME = home;
  try {
    await runTests({
      vscodeExecutablePath: process.env.VSCODE_EXECUTABLE,
      extensionDevelopmentPath: extensionRoot,
      extensionTestsPath: suite,
      launchArgs: [workspaceFile, '--user-data-dir', join(root, 'data'), '--extensions-dir', join(root, 'extensions'), '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes'],
    });
  } finally {
    // Stop the daemon the extension spawned inside the throwaway home.
    try {
      const info = JSON.parse(await readFile(join(home, 'daemon.json'), 'utf8'));
      const command = execFileSync('ps', ['-p', String(info.pid), '-o', 'command='], { encoding: 'utf8' });
      if (command.includes('daemon')) process.kill(info.pid, 'SIGTERM');
    } catch {}
  }
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
