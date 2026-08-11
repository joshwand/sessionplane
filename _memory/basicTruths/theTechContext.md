# Tech Context

**Stack:** TypeScript, pnpm workspaces + project references, esbuild (extension + daemon single-file bundles), Vite (webview), Vitest everywhere, React + @tanstack/react-virtual (webview), ws (daemon), `@anthropic-ai/claude-agent-sdk` 0.3.226 against Claude Code CLI v2.1.227.

**Commands (repo root):**

- `pnpm build` — builds all packages in dependency order (~5s).
- `pnpm test` — all unit/integration tests, no network or real ~/.claude.
- `VSAGENT_LIVE=1 npx vitest run test/live.test.ts` (from `packages/daemon`) — opt-in live tests driving a real CC session through the production daemon bundle; uses the developer's real ~/.claude and subscription, keeps turns tiny (haiku, one-liners).
- `node packages/extension/runTest.mjs` — in-VS Code smoke test (downloads VS Code, activates extension, daemon must list sessions).
- F5 in VS Code — "Run Extension" profile (no preLaunchTask, `--disable-extensions`); "Run Extension (with build)" variant runs the build task first.

**Env overrides (all in `daemon/src/env.ts`):** `VSAGENT_CLAUDE_DIR`, `VSAGENT_CLAUDE_STATE_FILE`, `VSAGENT_HOME` (fixture roots for tests), `VSAGENT_CLAUDE_EXECUTABLE` (CLI path for the SDK), `VSAGENT_DEBUG_RUNNER=1` (log SDK messages to stderr).

**Conventions:**

- Strict package boundaries (see projectScope.md); zod `.passthrough()` tolerance for CC schema drift.
- Transcript fixtures are scrubbed real data; regenerate with `scripts/scrub-fixture.mjs`.
- Daemon spawned by the extension has `stdio: 'ignore'` — daemon-side errors are invisible; the vsagent output channel logs client-side connection state.
- The live tests leave tiny throwaway sessions under temp-dir project folders in `~/.claude/projects`; harmless.
- Screenshots of Alex's screen only capture the active Space; visual verification of VS Code windows needs Alex.
