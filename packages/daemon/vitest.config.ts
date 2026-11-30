import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // These integration tests deliberately exercise durable writes, supervisor
    // processes, and capacity limits.  Giving every CPU a file at once makes
    // their filesystem deadlines contend with each other, without increasing
    // the concurrency exercised inside the tests.
    minWorkers: 1,
    maxWorkers: 1,
    // TASK-110: without this, constructing a DaemonServer with no
    // DaemonServerOptions.modelListFetchers override spawns the real,
    // installed claude/codex CLIs at listen() time. See the setup file for
    // what it mocks and guards, and why.
    setupFiles: ['./test/setup/no-real-provider-cli.ts', './test/setup/fixture-cwds-exist.ts'],
    // TASK-110: vitest externalizes third-party node_modules packages by
    // default, loading them through Node's own module resolver rather than
    // vitest's mocked one -- so the setup file's vi.mock('child_process'/
    // 'node:child_process') guard never saw the Agent SDK's own internal
    // `import { spawn } from "child_process"` (confirmed by reading its
    // bundled core.mjs) without this. Inlining the SDK routes it through the
    // same mocked module graph as our own source files.
    server: {
      deps: {
        inline: [/@anthropic-ai\/claude-agent-sdk/],
      },
    },
  },
});
