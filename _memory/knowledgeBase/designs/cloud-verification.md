# Cloud verification runs

Status: proposed. Nothing is implemented. The first task is a spike that proves
VS Code with the vsagent VSIX boots and records inside an E2B Desktop sandbox.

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

## Risks to settle in the spike

- Electron under Xvfb in the sandbox VM: `--no-sandbox`, `/dev/shm` size, GPU
  flags.
- Cold start from a prebuilt template, and total run wall clock.
- Whether screenshots at the sandbox resolution are legible enough for the
  driver to read the chat webview.

## Remaining work

Tracked under the Backlog parent task "Cloud verification runs on E2B".
Sequence: spike (boot, screenshot, MP4), template, run script, MCP server and
driver prompt, live mode, agent workflow documentation in AGENTS.md.
