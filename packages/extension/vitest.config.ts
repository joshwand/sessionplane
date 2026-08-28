import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

// The extension imports `vscode`, which only exists inside the extension host.
// Tests that exercise host-facing code resolve it to a stub instead; the
// modules under test take their panels and clients as parameters, so the stub
// only has to satisfy the import.
export default defineConfig({
  // Only this package's own tests. The .vscode-test directory holds the VS
  // Code build @vscode/test-electron downloads for the smoke suite, whose
  // bundled test files must not be collected here.
  include: ['test/**/*.test.ts'],
  resolve: {
    alias: {
      vscode: fileURLToPath(new URL('./test/vscode-stub.ts', import.meta.url)),
    },
  },
});
