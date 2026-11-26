# Cloud verification runs

Status: proposed. A spike script (TASK-149.1) confirmed that VS Code with the
vsagent VSIX boots and records inside an E2B Desktop sandbox. The template, the
driver and the run script are not built.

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
- **Driver: Claude Code inside the sandbox.** Headless `claude -p` drives the
  desktop through a small computer-use MCP server. It also keeps Bash and Read,
  so it can inspect `daemon.log` and the extension output channel.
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

- `E2B_API_KEY` stays on the Mac; it is never uploaded.
- The driver needs a Claude credential inside the sandbox
  (`CLAUDE_CODE_OAUTH_TOKEN` or an API key). That places a credential in a
  third-party VM for every run; a capped API key limits the exposure. Choice
  open until the driver task.
- `--live` runs pass the same credential to the extension's provider CLI.

## Spike findings (TASK-149.1)

`scripts/verify-cloud/spike.mjs` proves the host. Run with
`node --env-file="$HOME/.apikeys" scripts/verify-cloud/spike.mjs [vsix]`, or with
`E2B_API_KEY` already exported. Artifacts go to the untracked `.verify-runs/`.

- VS Code 1.105.1 (linux-x64 tarball from `update.code.visualstudio.com`) runs
  in the stock E2B `desktop` template at 1600x900. No extra libraries were
  needed. The VSIX installs with `code --install-extension`, and the vsagent
  view renders.
- Launch flags used: `--no-sandbox --disable-gpu --disable-dev-shm-usage
  --disable-workspace-trust --skip-welcome --skip-release-notes`, plus a throwaway
  `--user-data-dir` and `--extensions-dir`. Not yet tested: which of these are
  actually required.
- The view is revealed by opening the command palette through xdotool and
  running "View: Show Agent Sessions".
- Recording: `ffmpeg -f x11grab` (libx264, ultrafast, yuv420p, 15 fps) produces
  a valid MP4 when stopped with SIGINT inside the sandbox.
- Timings, one cold run with a per-run download: sandbox create 9.7 s, VS Code
  download and VSIX install 8.7 s, VS Code window 8.1 s. The run's total
  (88.5 s) is mostly fixed sleeps. The custom template (TASK-149.2) removes the
  download.
- Sidebar text is legible at 1600x900. The Codex toast "codex app-server exited
  (1)" is expected when the provider executables are `/usr/bin/false`.

## Open risks

- The VS Code window opens at about 1440x900, offset by the Xfce panel. The
  run script should maximize it.
- Chat-webview legibility for the driver is untested until TASK-149.3 and
  TASK-149.4 exist.

## Remaining work

Tracked under the Backlog parent task "Cloud verification runs on E2B".
Sequence: spike (boot, screenshot, MP4), template, run script, MCP server and
driver prompt, live mode, agent workflow documentation in AGENTS.md.
