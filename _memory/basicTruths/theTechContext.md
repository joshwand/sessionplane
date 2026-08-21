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

**Environment traps (each cost real time at least once):**

- node and pnpm come from asdf shims and are not on the default PATH. Every shell must
  start with `export PATH="$HOME/.asdf/shims:$PATH"` or neither resolves.
- `@vscode/vsce`'s `.vscodeignore` parser is not gitignore-ordered: it splits lines into
  an ignore list and a negate list, and negate always wins regardless of line order, so
  a subset cannot be re-excluded after a directory-wide `!`. `packages/extension/.vscodeignore`
  is a strict allowlist, so any new build output must be admitted explicitly. Asserting
  against the dist directory does not prove a file ships — assert against `vsce ls`,
  which is how a two-year-latent blank-sidebar defect was finally caught.
- jsdom cannot verify accessible names: testing-library's dom-accessibility-api computes
  a different, cleaner name than Chromium does, so name-pollution defects pass in vitest
  and fail for real users. Verify those in headless Chromium. jsdom also matches no
  pseudo-classes, so `:hover`/`:focus` rules and computed lengths such as `1lh` cannot
  be asserted and need a live check.
- The CLI reports hitting the "monthly spend limit" even when the binding constraint is
  the 5-hour or weekly window. The settings link it offers is usually not the right
  action; waiting for the window to roll over is. When this happens, use bash tool to sleep until the window rolls over, then resume work.
