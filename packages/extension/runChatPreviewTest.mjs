// Isolated real-editor test; does not activate the daemon or touch user sessions.
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { runTests } from '@vscode/test-electron';

const root = await mkdtemp(join(tmpdir(), 'sessionplane-preview-'));
const extension = join(root, 'extension');
await mkdir(extension);
await writeFile(join(extension, 'package.json'), JSON.stringify({
  name: 'sessionplane-preview-test', publisher: 'joshwand', version: '0.0.1', engines: { vscode: '^1.95.0' },
  main: './suite.js',
  contributes: { customEditors: [{ viewType: 'sessionplane.chat', displayName: 'Agent Chat',
    selector: [{ filenamePattern: '*.sessionplane-session' }, { filenamePattern: 'sessionplane-session:/**' }], priority: 'option' }] },
}));
await build({ entryPoints: [fileURLToPath(new URL('src/test/chat-preview.ts', import.meta.url))],
  outfile: join(extension, 'suite.js'), bundle: true, platform: 'node', format: 'cjs', external: ['vscode'] });
delete process.env.ELECTRON_RUN_AS_NODE;
const probe = createServer();
await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
const debugPort = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
await runTests({
  vscodeExecutablePath: process.env.VSCODE_EXECUTABLE,
  extensionDevelopmentPath: extension,
  extensionTestsPath: join(extension, 'suite.js'),
  extensionTestsEnv: { SESSIONPLANE_PREVIEW_DEBUG_PORT: String(debugPort) },
  launchArgs: ['--user-data-dir', join(root, 'data'), '--extensions-dir', join(root, 'extensions'),
    `--remote-debugging-port=${debugPort}`,
    '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--disable-extensions'],
});
