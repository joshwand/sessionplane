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
    setupFiles: ['./test/setup/no-real-provider-cli.ts'],
  },
});
