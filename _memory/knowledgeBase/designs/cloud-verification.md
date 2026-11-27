# Cloud verification runs

Status: partly built. The spike script (TASK-149.1), the `vsagent-verify` E2B
template (TASK-149.2) and the computer-use MCP server (TASK-149.3) exist and
were verified in live sandboxes. The run script, driver prompt and report
(TASK-149.4) are not built.

## Goal

Agents verify UI behavior of a branch in a real VS Code without using the
maintainer's desktop. A run returns an MP4 of the whole session, labelled
screenshots and a per-item pass/fail report, so a claim of "verified" is backed
by an artifact a human can inspect.

## Decisions

- **Host: E2B Desktop sandbox.** It provides Xvfb, Xfce, x11vnc, xdotool and
  ffmpeg in its `desktop` template, a TypeScript SDK (`e2b`, `@e2b/desktop`),
  a view-only live stream URL, and custom templates whose start state is
  snapshotted. Daytona was the runner-up (built-in MP4 recording and an
  accessibility tree, higher cost, egress allow-list on low tiers).
- **Driver: Claude Code on the launching host, not in the sandbox.** Headless
  `claude -p` runs where the run script runs: the Mac, or a GitHub Actions
  runner. The computer-use MCP server also runs on that host and performs each
  action inside the sandbox through the E2B SDK (remote `xdotool` and `ffmpeg`
  commands, file download for screenshots). The sandbox holds the display and
  VS Code only, never a credential, in fixture mode. The driver reads
  `daemon.log` and other logs after the run script downloads them.
- **Launch hosts: the Mac and GitHub Actions.** The run script takes every
  credential from environment variables so the same command works in both. A
  `workflow_dispatch` workflow wraps it for CI.
- **Session realism: both, per run.** Default runs use scrubbed transcript
  fixtures (`VSAGENT_CLAUDE_DIR`) and the fake provider CLI, so the extension
  under test has no provider credentials. `--live` runs the real `claude` CLI
  for tiny haiku sessions, for streaming and permission-prompt checks.
- **Trigger: agents on demand.** An agent runs one command with a branch or
  VSIX and a plain-language checklist, waits, and attaches the artifacts to the
  Backlog task. No automatic runs on push.

## Components (proposed)

1. **Template.** Built from the E2B `desktop` base. Adds a pinned VS Code
   (Electron build, not code-server), Node 22, pnpm, the `claude` CLI and the
   computer-use MCP server. VS Code is baked into the template rather than
   downloaded per run.
2. **Run script** (`scripts/verify-cloud.mjs`, Mac side). Builds or accepts a
   VSIX, creates a sandbox, uploads the VSIX, checklist and fixtures, starts
   `ffmpeg -f x11grab`, launches VS Code with the extension, runs the driver,
   downloads artifacts into an untracked run directory, then kills the sandbox.
3. **Computer-use MCP server.** Tools for screenshot, click, double-click,
   type, key, scroll and wait. Every screenshot is also written to the artifact
   directory with a step label so the report can cite frames.
4. **Report.** `report.json` with one entry per checklist item: status, the
   evidence screenshot path, and a note. An item without a cited screenshot is
   a failure.

## Credentials

- `E2B_API_KEY` and the Claude credential stay on the launching host. Neither
  is uploaded to the sandbox in fixture mode.
- On the Mac the driver uses the normal Claude Code login. In GitHub Actions
  the credential is a repository secret: either a subscription token from
  `claude setup-token` (`CLAUDE_CODE_OAUTH_TOKEN`, draws on the plan's usage
  limits) or a pay-as-you-go API key whose prepaid balance, with auto-reload
  off, caps spend. The choice is made when the workflow is built.
- The workflow runs on `workflow_dispatch` only, so secrets never reach
  unreviewed code; GitHub also withholds secrets from fork pull requests.
- `--live` runs need a credential inside the sandbox for the extension's real
  provider CLI. Which credential, and how to limit it, is decided in TASK-149.5.

Rejected: running the driver inside the sandbox. It would place a Claude
credential in a third-party VM on every run, and a Pro plan offers no per-key
budget to limit the exposure.

## Spike findings (TASK-149.1)

`scripts/verify-cloud/spike.mjs` proves the host. Run with
`node --env-file="$HOME/.apikeys" scripts/verify-cloud/spike.mjs [vsix]`, or with
`E2B_API_KEY` already exported. Artifacts go to the untracked `.verify-runs/`.

- VS Code 1.105.1 (linux-x64 tarball from `update.code.visualstudio.com`) runs
  under the E2B desktop at 1600x900 with no extra libraries. The VSIX installs
  with `code --install-extension`, and the vsagent view renders.
- The view is revealed by opening the command palette through xdotool and
  running "View: Show Agent Sessions".
- Recording: `ffmpeg -f x11grab` (libx264, ultrafast, yuv420p, 15 fps) produces
  a valid MP4 when stopped with SIGINT inside the sandbox.
- Sidebar text is legible at 1600x900. The Codex toast "codex app-server exited
  (1)" is expected when the provider executables are `/usr/bin/false`.
- Spike options: `--template NAME|stock` (default `vsagent-verify`),
  `--drop-flag FLAG` (repeatable), `--quick` (skips the recording wait).

## Template (TASK-149.2)

- `scripts/verify-cloud/template/` defines `vsagent-verify`, which extends the
  E2B `desktop` template with VS Code 1.105.1 at `/opt/vscode` (`code` on PATH),
  Node 22, pnpm 10.12.1 and `@anthropic-ai/claude-code` 2.1.332, on 4 CPU and
  8 GB. Build with `pnpm verify-cloud:template`. No credentials, VSIX or MCP
  server are baked in; the run uploads them.
- The start command is inherited from the base. Declaring
  `setStartCmd('/start_command.sh', ...)` fails the build because that file is
  not in the derived filesystem.
- The stock template ships an unpinned `/usr/bin/code`, so the `stock` path
  downloads the pinned build.
- Launch flags: only `--disable-workspace-trust` is required; without it the
  palette command does not reveal the view. `--skip-welcome` keeps the Welcome
  tab out of screenshots. `--no-sandbox`, `--disable-gpu` and
  `--disable-dev-shm-usage` were removed individually and together with no
  change in rendering. The throwaway user-data and extensions dirs stay.
- Window: the window manager's maximize leaves an 80 px strip and `wmctrl` is
  absent, so the script uses `xdotool windowmove 0 27 windowsize 1600 873`.
- Timings from the template: sandbox create 4 to 8 s, VSIX install about 3.5 s,
  VS Code window 4 to 7.5 s. Totals (about 80 s) are dominated by fixed sleeps.
- Artifacts land in `VERIFY_RUNS_DIR`, default `<main checkout>/.verify-runs`,
  in directories suffixed with the process id, so worktree cleanup does not
  delete them.

## Computer-use MCP server (TASK-149.3)

- `scripts/verify-cloud/mcp/` (`core.ts` with injected exec, filesystem and
  sleep; `index.ts` stdio entry). `pnpm build:verify-mcp` bundles it into one
  `dist/computer-use-mcp.mjs` with no runtime node_modules; `pnpm
  test:verify-mcp` runs its unit tests.
- Tools: `screenshot {label?}`, `click {x, y, button, double}`, `type {text}`,
  `key {keys}` (xdotool key syntax, space-separated), `scroll {x, y, direction,
  amount}`, `move {x, y}`, `wait {ms <= 30000}`. Inputs are validated with zod;
  external programs run through `execFile` with argument arrays.
- `screenshot` captures with `ffmpeg -f x11grab -frames:v 1` (ImageMagick is
  absent). It saves the full-resolution PNG as
  `$VERIFY_ARTIFACT_DIR/NNN-<label>.png` (default `/home/user/artifacts`; NNN
  resumes after the highest existing step) and a model copy
  `NNN-<label>.png.model.png` scaled to a long edge of at most 1568 px and about
  1.15 MP. It returns the model copy as an image block plus a text block with
  the saved path and both sizes.
- Pointer tools map coordinates from the latest screenshot's image space back
  to display pixels and refuse to act before a screenshot exists.
- `live-check.mjs` proved click mapping, typing and capture in a stock
  sandbox (typed text landed in a terminal at the predicted position).

## Open risks

- Chat-webview legibility for the driver is untested until TASK-149.4.
- `type` and `key` have no guard against typing secrets onto the display,
  which is recorded in the MP4.
- The `.model.png` copies sit in the artifact directory; the uploader may skip
  them.
- Template pins (VS Code, claude-code, pnpm) change only through a deliberate
  rebuild.
- `scroll` is covered only by unit tests.

## Remote execution for the MCP server (TASK-149.4)

- `scripts/verify-cloud/mcp/host.ts` is a stdio MCP server that runs on the
  launching host, built to `dist/computer-use-mcp-host.mjs` by `pnpm
  build:verify-mcp-host`. It needs `E2B_API_KEY`, `E2B_SANDBOX_ID` and
  `VERIFY_ARTIFACT_DIR`, and attaches with `Sandbox.connect(id)`. The sandbox
  needs no Node, MCP server or credential.
- `host-adapter.ts` supplies `core.ts` with E2B-backed dependencies. `exec`
  joins program and arguments with `shellQuote` (single-quote wrapping, NUL
  rejected) and runs them through `sandbox.commands.run` with `DISPLAY=:0`; a
  non-zero exit becomes a tool error with stderr. Hostile-string quoting is
  tested by a real `sh -c` round trip.
- With the optional `Deps.capture`, `screenshot` captures under
  `/tmp/verify-capture` in the sandbox, reads both PNGs back as bytes, and
  writes them to `VERIFY_ARTIFACT_DIR` on the host. Without it the in-sandbox
  path is unchanged.
- Measured medians from a Mac: screenshot 1.04 s, click 0.39 s (two round
  trips), type 0.16 s, key 0.15 s. Model latency dominates an agent loop.
- `host-live-check.mjs` proved the path in a `vsagent-verify` sandbox.
- The host entry files are not covered by the repo's typecheck; esbuild
  bundles them.

## Remaining work

Tracked under the Backlog parent task "Cloud verification runs on E2B".
Done: spike, template, MCP server. Next: run script with the host-side MCP
entry and driver prompt (TASK-149.4), then the GitHub Actions workflow
(TASK-149.7), live mode (TASK-149.5) and AGENTS.md documentation (TASK-149.6).
