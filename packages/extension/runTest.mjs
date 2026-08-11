// Downloads a VS Code build and runs the smoke suite inside a real
// extension host: node runTest.mjs

import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

import { runTests } from '@vscode/test-electron';

const root = dirname(fileURLToPath(import.meta.url));

try {
  await runTests({
    extensionDevelopmentPath: root,
    extensionTestsPath: resolve(root, 'dist', 'test-suite.js'),
    launchArgs: ['--disable-workspace-trust', '--skip-welcome', '--skip-release-notes'],
  });
} catch (error) {
  console.error('vscode smoke test failed:', error);
  process.exit(1);
}
