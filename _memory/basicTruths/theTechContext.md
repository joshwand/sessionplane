# Tech Context

**Stack:** TypeScript, pnpm workspaces + project references, esbuild (extension + daemon single-file bundles), Vite (webview), Vitest everywhere, React + @tanstack/react-virtual (webview), ws (daemon), `@anthropic-ai/claude-agent-sdk` declared as `^0.3.226`; Codex protocol bindings vendored from CLI 0.153.3. Installed CLI versions are environment facts, not pinned by these notes.

**Commands (repo root):**

- `pnpm build` — builds all packages in dependency order (~5s).
- `pnpm test` — all unit/integration tests, no network or real ~/.claude.
- `VSAGENT_LIVE=1 npx vitest run test/live.test.ts` (from `packages/daemon`) — opt-in live tests driving a real CC session through the production daemon bundle; uses the developer's real ~/.claude and subscription, keeps turns tiny (haiku, one-liners).
- `node packages/extension/runTest.mjs` — in-VS Code smoke test (downloads VS Code, activates extension, daemon must list sessions).
- F5 in VS Code — "Run Extension" profile (no preLaunchTask, `--disable-extensions`); "Run Extension (with build)" variant runs the build task first.

**Env overrides (path defaults in `daemon/src/env.ts`; runtime switches near their consumers):** `VSAGENT_CLAUDE_DIR`, `VSAGENT_CLAUDE_STATE_FILE`, `VSAGENT_HOME` (fixture roots for tests), `VSAGENT_CLAUDE_EXECUTABLE` (CLI path for the SDK), `VSAGENT_DEBUG_RUNNER=1` (log SDK messages to stderr), `VSAGENT_CODEX_HOME` (falls back to `CODEX_HOME`), and `VSAGENT_DETACHED_JOBS=1` (opt-in recursive task and detached-job services; does not enable periodic sampling).

**Conventions:**

- Strict package boundaries (see projectScope.md); zod `.passthrough()` tolerance for CC schema drift.
- Transcript fixtures are scrubbed real data; regenerate with `scripts/scrub-fixture.mjs`.
- Daemon spawned by the extension has `stdio: 'ignore'`; raw stderr is lost. The daemon logger writes bounded/rotated `daemon.log` and `daemon.log.1` under `VSAGENT_HOME`; the vsagent output channel logs client-side connection state. Use the explicit Restart Daemon command after replacing a running bundle.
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

**Defect shapes (each one produced a green signal while being wrong — look for these by name):**

- **`decorate()`/`remember()` straddling an await.** `decorate()` calls `remember()`
  unconditionally, so any caller that captures `lastPublished`, awaits something, and
  then decorates the pre-await snapshot will silently overwrite whatever a concurrent
  path published during the await. Nothing looks wrong on the wire until a later
  broadcast happens to differ, so it surfaces as a rare failure under parallel load and
  never in isolation. Cost: B52, found only because a single unexplained test failure
  was chased instead of being written off as a flake. Re-read the map entry after the
  await. `decoratedSession` has a narrower look-alike left unfixed on purpose — feeding
  it `lastPublished` would break sidecar demotion.
- **Two `useImperativeHandle` calls after a merge.** When two branches each add a method
  to the same component's handle, git merges both calls in without a conflict and only
  the second registers. Both features then appear present in the source and each
  branch's own tests still pass, while each silently disables the other. Cost: nearly
  shipped when B40 met B39 on Composer. Merge them into one call; whenever two branches
  touch the same handle, check for a duplicate call before trusting a clean merge.
- **Assertions inside an async generator that the caller wraps in try/catch.**
  `consume()` swallows throws as a runner `'error'` status, so `expect()` failures
  written inside it vanish and the test passes no matter what the code does. Cost: B30's
  failing-first test passed spuriously on the first attempt. Snapshot inside the
  generator, assert outside it. More generally: a failing-first test that passes on the
  first try has not proved anything yet — find out why before moving on.
