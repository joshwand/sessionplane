import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

// The extension imports `vscode`, which only exists inside the extension host.
// Tests that exercise host-facing code resolve it to a stub instead; the
// modules under test take their panels and clients as parameters, so the stub
// only has to satisfy the import.
export default defineConfig({
  resolve: {
    alias: {
      vscode: fileURLToPath(new URL('./test/vscode-stub.ts', import.meta.url)),
    },
  },
});
