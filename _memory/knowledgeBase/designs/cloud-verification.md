# Cloud verification runs

Status: usable from the Mac and from GitHub Actions in fixture mode. The spike (TASK-149.1), the
`sessionplane-verify` template (TASK-149.2), the computer-use MCP server
(TASK-149.3) and the run script with host-side driver (TASK-149.4) are built and
verified in live sandboxes, and the GitHub Actions workflow (TASK-149.7) passed a
dispatched run. Evidence is written into Backlog tasks (TASK-149.8). Not built: PR-triggered
runs (TASK-149.9), live mode (TASK-149.5) and agent documentation (TASK-149.6).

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
  fixtures (`SESSIONPLANE_CLAUDE_DIR`) and the fake provider CLI, so the extension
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
  off, caps spend. Chosen: the subscription token, stored as the
  `CLAUDE_CODE_OAUTH_TOKEN` repository secret alongside `E2B_API_KEY`. The run
  script passes `CLAUDE_CODE_OAUTH_TOKEN` through to the driver when it is set
  and still strips API-key variables.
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
  with `code --install-extension`, and the SessionPlane view renders.
- The view is revealed by opening the command palette through xdotool and
  running "View: Show Agent Sessions".
- Recording: `ffmpeg -f x11grab` (libx264, ultrafast, yuv420p, 15 fps) produces
  a valid MP4 when stopped with SIGINT inside the sandbox.
- Sidebar text is legible at 1600x900. The Codex toast "codex app-server exited
  (1)" is expected when the provider executables are `/usr/bin/false`.
- Spike options: `--template NAME|stock` (default `sessionplane-verify`),
  `--drop-flag FLAG` (repeatable), `--quick` (skips the recording wait).

## Template (TASK-149.2)

- `scripts/verify-cloud/template/` defines `sessionplane-verify`, which extends the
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

## Run script and driver (TASK-149.4)

- `scripts/verify-cloud/run.mjs` (`pnpm verify-cloud`, run with
  `node --env-file="$HOME/.apikeys"` or exported `E2B_API_KEY`) takes
  `--checklist FILE` (one item per line, `#` comments skipped), `--vsix`
  (default: build from the checkout), `--template` (default `sessionplane-verify`),
  `--model` (default `sonnet`) and `--max-turns` (default 60). `--live` exits
  with a not-implemented message until TASK-149.5. `sandbox.mjs` holds the
  sandbox and VS Code lifecycle shared with `spike.mjs`; `run-lib.mjs` holds the
  pure parsing, schema and evidence-rule helpers (`pnpm test:verify-run`).
- Order: build or locate the VSIX and bundle the host MCP; create the sandbox,
  install the extension, upload scrubbed transcript fixtures from
  `packages/transcript/test/fixtures` as `projects/<mangled cwd>/<id>.jsonl`
  under `/home/user/fixture-claude` (`SESSIONPLANE_CLAUDE_DIR`); start recording;
  launch VS Code with provider executables `/usr/bin/false`; reveal the Agent
  Sessions view; run the driver; stop recording, download `session.mp4`,
  `daemon.log` and the other logs; kill the sandbox in `finally`.
- `SESSIONPLANE_HOME` is set to `/home/user/.sessionplane`, the default. The extension's
  daemon client reads `~/.sessionplane/daemon.json` regardless of `SESSIONPLANE_HOME`, so
  any other value leaves the sidebar on "Connecting to daemon...".
- Driver: host-side `claude -p` with a generated `mcp-config.json` and
  `--strict-mcp-config`. The server key is `verify-display` because Claude Code
  reserves the name `computer-use` and silently skips a server with it.
  `E2B_API_KEY` appears in the config as `${E2B_API_KEY}`, so the key is not
  written to disk; it remains in the driver process environment, which is safe
  only because every built-in tool (Bash, Read, Edit, Write, Glob, Grep, web,
  Task) is disallowed and only the seven display tools are allowed. Anthropic
  key and token variables are removed so the host login is used. The prompt is
  `driver-prompt.md`, appended to the system prompt; the checklist goes on
  stdin; the driver runs with the run directory as cwd so no project CLAUDE.md
  loads.
- The driver's final message is `{"items":[{"index","status","evidence",
  "note"}]}`, validated with zod. A missing verdict, a missing or nonexistent
  cited screenshot, or a citation of a `.model.png` or non-screenshot file
  becomes `fail`. `report.json` records items, driver model, cost, turns,
  duration and error, phase timings, sandbox id and `allPassed`; the script
  exits non-zero unless every item passes.
- Demo (`checklists/sidebar-smoke.txt`, three items): all passed, and the
  orchestrator's own reading of the cited screenshots agreed. Driver 10 turns,
  about $0.09, 15 s; whole run about 59 s. Failed runs cost $0.10 to $0.13.
  The extension's chat editor was legible to the driver at 1600x900.

## GitHub Actions workflow (TASK-149.7)

- `.github/workflows/verify-cloud.yml` is dispatch-only. Inputs: `ref`
  (default `main`), `checklist` (optional inline text, preferred),
  `checklist_file` (default the sidebar smoke list), `model` (default
  `sonnet`), `max_turns` (default 60). Dispatch with
  `gh workflow run verify-cloud.yml --ref main -f ref=<branch-or-sha>`.
- Read-only contents permission, checkout without persisted credentials, a
  concurrency group and a 30-minute timeout. Inputs reach shell only through
  `env:`.
- It installs the Claude Code CLI at the `CLAUDE_CODE_VERSION` pinned in
  `template/template.mjs`, so the runner and the sandbox agree, and fails early
  if `E2B_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN` is empty. Secrets are exposed
  only to the run step. `buildDriverEnv` in `run-lib.mjs` keeps
  `CLAUDE_CODE_OAUTH_TOKEN` for the driver and strips the Anthropic API-key
  variables.
- Runs write to `$RUNNER_TEMP/verify-runs` (`VERIFY_RUNS_DIR`). The job writes
  each report's summary to the step summary, checks that `mcp-config.json`
  holds only the `${E2B_API_KEY}` placeholder, and always uploads the run
  directory as the `verify-cloud-run` artifact (VSIX, MP4, screenshots, logs,
  report).
- First dispatched run: 2 min 35 s job, all three smoke items passed, driver 10
  turns at about $0.07. The orchestrator reviewed the downloaded screenshots
  and found no token strings in the JSON or log artifacts.
- The pinned action versions (checkout, setup-node, upload-artifact and
  pnpm/action-setup at v4) target Node 20, which GitHub now forces onto Node 24
  with a deprecation warning.

## Evidence in Backlog tasks (TASK-149.8)

- `run.mjs` requires `--task TASK-ID`, or `--no-task` to opt out. It validates
  the id format and checks that the task exists with `backlog task view` before
  creating a sandbox; a usage error exits with code 2.
- Every run writes `evidence.md` in its run directory: a header (run id, date,
  git ref and sha, model, driver turns and cost, result), a per-item table
  (item, status, note, inline cited screenshot) and links to `session.mp4` and
  `report.json`. Note cells escape `|` and turn newlines into `<br>`.
- With `--task`, only the cited full-resolution PNGs are copied to
  `docs/verify-evidence/<TASK-ID>/<run-id>/`, and the same evidence is appended
  to the task notes with `backlog task edit --append-notes`. Image links are
  relative to `.backlog/tasks/` (`../../docs/verify-evidence/...`,
  percent-encoded) so they render on GitHub and in editor previews.
- The MP4 is never committed. Local runs link it and `report.json` with paths
  relative to the file being written (`../../.verify-runs/<run-id>/...` from a
  task file), labelled local only; committed notes never contain absolute or
  home paths, and a unit test asserts it. CI runs (detected by
  `GITHUB_RUN_ID`, `GITHUB_SERVER_URL`, `GITHUB_REPOSITORY`) link the workflow
  run page.
- The script does not commit; it prints the PNG directory and task file to
  commit. The writer is `writeEvidence({ runDir, repoRoot, taskId, env, meta })`
  in `scripts/verify-cloud/evidence.mjs`, so an attach command can run it on a
  downloaded CI artifact directory.
- `pnpm verify-cloud:attach <gh-run-id> --task TASK-ID` (`attach.mjs`)
  attaches a finished GitHub Actions run. It needs an authenticated `gh`,
  validates the task like `run.mjs`, refuses runs that are not completed or
  lack a `verify-cloud-run` artifact (failed runs are attachable), downloads the
  artifact to a temp directory outside the repo, and calls `writeEvidence` for
  each run directory. Ref, 12-character SHA and date come from the run's
  `headBranch`, `headSha` and `createdAt`; the Video and Report links point at
  the workflow run page because those files exist only in the expiring
  artifact. It prints the files to commit and does not commit.
- TASK-149.8 carries one local and one CI evidence block. On GitHub's file
  view all six screenshots load (relative links resolve to `raw/main/...`).

## Open risks

- Only the all-pass path has run end to end live; failure paths are covered by
  unit tests and by live runs that failed for other reasons.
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
- `host-live-check.mjs` proved the path in a `sessionplane-verify` sandbox.
- The host entry files are not covered by the repo's typecheck; esbuild
  bundles them.

## Remaining work

Tracked under the Backlog parent task "Cloud verification runs on E2B".
Done: spike, template, MCP server, run script and driver. Next: the GitHub
Actions workflow (TASK-149.7), live mode (TASK-149.5) and AGENTS.md
documentation (TASK-149.6).
