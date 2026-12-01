# Tech Context

**Stack:** TypeScript, pnpm workspaces + project references, esbuild (extension + daemon single-file bundles), Vite (webview), Vitest everywhere, React + @tanstack/react-virtual (webview), ws (daemon), `@anthropic-ai/claude-agent-sdk` declared as `^0.3.226`; Codex protocol bindings vendored from CLI 0.153.3. Installed CLI versions are environment facts, not pinned by these notes.

**Commands (repo root):**

- `pnpm build` — builds all packages in dependency order (~5s).
- `pnpm test` — all unit/integration tests, no network or real ~/.claude. Daemon test files run in one worker because real durable writes and supervisor subprocesses contend under file-level parallelism; concurrency assertions inside individual tests remain enabled. Bulk durability fixtures for output capacity, retention, registry retirement, and delivery receipts use explicit per-case integration deadlines while retaining real durable writes. `packages/daemon/test/setup/no-real-provider-cli.ts` (vitest `setupFiles`) stubs the startup model-list fetchers and makes any spawn of the resolved real `claude` or `codex` executable throw; the Agent SDK is inlined (`test.server.deps.inline`) because it imports the bare `child_process` specifier, which an externalized package would resolve past the mock. Tests that launch the built `dist/daemon.js` as a separate process are outside that guard and set `SESSIONPLANE_CLAUDE_EXECUTABLE`/`SESSIONPLANE_CODEX_EXECUTABLE` to a fake or `/usr/bin/false`.
- `pnpm release:patch` / `release:minor` / `release:major` — require typecheck, build, and tests to pass before changing manifest versions, committing, tagging, or pushing. GitHub repeats verification before packaging the tagged release; see the README release instructions.
- `SESSIONPLANE_LIVE=1 npx vitest run test/live.test.ts` (from `packages/daemon`) — opt-in live tests driving a real CC session through the production daemon bundle; uses the developer's real ~/.claude and subscription, keeps turns tiny (haiku, one-liners).
- `node packages/extension/runTest.mjs` — in-VS Code smoke test (downloads VS Code, activates extension, daemon must list sessions).
- F5 in VS Code — "Run Extension" profile (no preLaunchTask, `--disable-extensions`); "Run Extension (with build)" variant runs the build task first.

**Env overrides (path defaults in `daemon/src/env.ts`; runtime switches near their consumers):** `SESSIONPLANE_CLAUDE_DIR`, `SESSIONPLANE_CLAUDE_STATE_FILE`, `SESSIONPLANE_HOME` (fixture roots for tests), `SESSIONPLANE_CLAUDE_EXECUTABLE` (CLI path for the SDK), `SESSIONPLANE_DEBUG_RUNNER=1` (log SDK messages to stderr), `SESSIONPLANE_CODEX_HOME` (falls back to `CODEX_HOME`), and `SESSIONPLANE_DETACHED_JOBS=0` (emergency opt-out for the recursive task and detached-job services, which are on by default; periodic sampling stays off either way).

**Conventions:**

- Strict package boundaries (see projectScope.md); zod `.passthrough()` tolerance for CC schema drift.
- Transcript fixtures are scrubbed real data from SessionPlane's own sessions only; regenerate with `scripts/scrub-fixture.mjs` (needs the untracked identity rules file) and verify with `check:fixtures`.
- Git history was rewritten on 2026-11-22 to remove private identifiers and fixture content. Commit IDs quoted from before then, outside this repo, belong to the old history, which is kept in the private `joshwand/vsagent-private-archive` repository; the old-to-new map is kept untracked by the maintainer. New content must pass `check:fixtures` and must not reintroduce home paths, personal addresses or other projects' names.
- Daemon spawned by the extension has `stdio: 'ignore'`; raw stderr is lost. The daemon logger writes bounded/rotated `daemon.log` and `daemon.log.1` under `SESSIONPLANE_HOME`; the SessionPlane output channel logs client-side connection state and each chat panel open and close, with the preview flag and whether the close came from extension shutdown. Use the explicit Restart Daemon command after replacing a running bundle.
- The live tests leave tiny throwaway sessions under temp-dir project folders in `~/.claude/projects`; harmless.
- Screen capture covers the active desktop Space; host verification must target the relevant VS Code window.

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

**Defect shapes:**

- **Event-loop counts used as async deadlines.** A fixed number of `setImmediate` callbacks can finish before filesystem work settles, especially on CI. Await the operation's completion signal; retain the test timeout as the bound for a genuine hang. Provider-fallback tests use the daemon's quota-switch completion promise so they also wait for replay and queued sends.
- **Wait deadlines equal to polling intervals.** Built-daemon job status is refreshed once per second, after supervisor status and durable metadata updates. Its lifecycle tests use explicit ten-second condition waits; Vitest's default one-second wait cannot reliably cover a child exit and a subsequent poll.
- **Mutation across an await.** A helper that both decorates and remembers a record
  can overwrite a newer concurrent publication when called with a pre-await snapshot.
  Re-read the owning map after asynchronous work; ensure the replacement preserves
  any distinct status/sidecar demotion semantics.
- **Duplicate `useImperativeHandle` calls.** Only the later registration survives.
  Merge methods into one handle when concurrent branches add component actions;
  a clean Git merge does not establish behavioral compatibility.
- **Assertions inside caught async generators.** A runner can translate a thrown
  assertion into an error event, leaving the test green. Capture values inside the
  generator and assert outside it. A failing-first test must fail for the intended
  reason before its success is meaningful.
