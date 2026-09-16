# vsagent: VS Code extension + daemon for managing coding-agent sessions

Status review 2026-09-16: this is the founding plan, not the current delivery
inventory. M1/M2 core workflows and the React sidebar are implemented; Codex has
advanced from spike to core-loop parity, and M3's opt-in manual-first detached
backend plus most dock/composer UI is implemented. Web/remote delivery remains
TASK-16; terminal log handoff, periodic sampling and several profile acceptance
items remain open. Later approved component designs refine this plan. See
[project scope](../../basicTruths/projectScope.md) and
[system architecture](../../basicTruths/systemArchitecture.md) for current state.
The original milestones and design-time measurements below are preserved as history.

## Context

Alex wants a first-class VS Code surface for coding-agent sessions — initially Claude Code running locally, later other agents (codex, pi) and remote substrates (ssh, docker/microvm, cloud runners), with eventual web/mobile clients. Core needs: machine-wide session browsing from ~/.claude organized by project, resume, a rich streaming chat UI (thinking, tools, diffs, subagents, collapsible, hyperlinked), sessions that keep running when VS Code quits, status/context/quota visibility, worktree workflows, forking and model switching, Pro/Max subscription auth. Quality bar: superb UX, resilient, fast, maintainable, cloud-portable.

Decisions made with Alex:
1. Standalone local daemon owns agent processes; the VS Code extension is a thin client over a WS API. Web/mobile later reuse the same API.
2. Primary driver is the Claude Agent SDK (TypeScript) / stream-json — not PTY scraping.
3. Milestone 1 = full chat loop: session list + resume + send + streamed rich rendering + status. Worktrees, config UI, quotas, forking follow.

## Verified foundation (researched this session, CC v2.1.227 installed)

SDK/CLI capabilities:
- `@anthropic-ai/claude-agent-sdk` `query()`: `resume`, `forkSession`, `sessionId`, `continue`, `model`, `permissionMode`, `allowedTools`, `includePartialMessages`, hooks, `canUseTool` approval callback. Query object: `interrupt()`, `setModel()` mid-session, `getContextUsage()`.
- SDK reads Pro/Max OAuth creds automatically (keychain / `~/.claude/.credentials.json`); `claude setup-token` for long-lived tokens. Alex's plan identity: `~/.claude.json` `oauthAccount.organizationType: "claude_max"`, tier `default_claude_max_5x`. No official quota API.
- SDK and CLI share the transcript store — sessions are interchangeable with the terminal.
- CLI: stream-json in/out both directions, `--include-partial-messages`, `--forward-subagent-text`, `--fork-session --resume <path> --session-id <new>` (fork = copy of records, uuids preserved, no lineage field). `claude agents --json` lists all live sessions (pid, sessionId, cwd, kind, busy/idle, working/blocked); CC ships an on-demand daemon (`~/.claude/daemon/roster.json` with per-worker ptySock/rendezvousSock).

Storage facts (~/.claude, all verified on disk):
- Transcripts `~/.claude/projects/<mangled-cwd>/<sessionId>.jsonl`; mangling lossy — real path from line `.cwd` or `~/.claude.json` `.projects`. Sizes p50 226KB / p90 1.2MB / max 251MB → incremental byte-offset tailing mandatory (CC's own jobs use `linkScanPath`/`linkScanOffset`).
- Line types: `assistant`/`user`/`attachment`/`progress`/`system` + sidecar markers (`ai-title`, `custom-title`, `summary`, `last-prompt`, `mode`, `permission-mode`, `worktree-state`, `relocated`, `pr-link`, `file-history-snapshot/delta`, `queue-operation`; last-one-wins). `uuid`/`parentUuid` form a tree; multiple children = fork points; active leaf via `last-prompt.leafUuid`. Content blocks: thinking/text/tool_use/tool_result/image. Tool results arrive as user lines with rich sibling `toolUseResult` — Edit/Write include `structuredPatch` (ready-made diff hunks); large outputs spill to `<sessionId>/tool-results/`. Compaction = user line with `isCompactSummary: true`.
- Subagents: `<sessionId>/subagents/agent-<17hex>.jsonl` + `.meta.json` (agentType, description, toolUseId, spawnDepth, model); link via toolUseId ↔ parent tool_use block.
- Live status: `~/.claude/sessions/<pid>.json` (status busy|idle|waiting + `waitingFor`, kind, `procStart` for PID-reuse guard, unix socket `/tmp/cc-socks/<pid>.sock`); `~/.claude/daemon/roster.json`; `~/.claude/jobs/<short8>/state.json` (state working|blocked|done|failed|stopped, `needs` = exact blocking question, `tokens`, `respawnFlags` = literal relaunch argv, worktreePath/Branch) + `timeline.jsonl`; `daemon-auth-status.json` `auth_required` must surface in UI.
- Context occupancy = last assistant usage sum (input + cache_read + cache_creation + output).
- `~/.claude/file-history/<sessionId>/<hash>@vN` = full pre-edit file contents, indexed by `file-history-delta` lines → powers real diff/rewind views.
- Titles: custom-title (last) → ai-title → summary → first user prompt. `history.jsonl` = cheap cross-project recency with real paths.
- Worktree convention: `<repo>/.claude/worktrees/<name>`, branch `worktree-<name>`, `settings.json` `worktree.baseRef`.
- Gotchas: `~/.claude.json` is CC-owned, strictly read-only for us; default `cleanupPeriodDays` 30 deletes transcripts (surface it); files are 0600; per-dir `sessions-index.json` is stale/legacy — build our own index.

Prior art to draw on:
- `_code/agent-dispatch/_memory/knowledgeBase/designs/agent-session-lifecycle.md` — lifecycle design (respawn/backoff/outcomes/crash detection/doorbell injection).
- `_code/ralph/ralph.py` — reference stream-json driving/rendering.
- `_code/agent-dispatch/.claude/hooks/budget_common.py`, `.claude/statusline.py` — context-occupancy and status-JSON parsing.
- `_code/josh-os/ai_usage_analyzer.py` — transcript parsing patterns.
- vibe-kanban conventions: worktree-per-task `<short-id>-<task-slug>`, executor abstraction.

## Architecture

pnpm workspaces + TypeScript project references. Boundary rule enforced by tsconfig/eslint: daemon and protocol never import `vscode`; webview never imports Node builtins. That mechanical separation is what makes the web/mobile port possible later.

```
packages/
  protocol/    # @vsagent/protocol — pure types + zod schemas; RPC method/event names
  transcript/  # @vsagent/transcript — ~/.claude reader lib: jsonl-tail, parser, tree,
               #   reduce (lines → ChatItem[]), store (projects/sessions/titles/status), watch
  daemon/      # @vsagent/daemon — standalone server: WS JSON-RPC, Runner abstraction,
               #   ClaudeSdkRunner, Observer (external sessions), incremental indexer
  extension/   # VS Code host: daemon-client (spawn-or-connect), tree view, chat panel host,
               #   file links/diff provider, @-mention completion
  webview/     # chat UI (React + Vite): virtualized MessageList, block components, Composer
```

Build: esbuild single-file bundles for extension + daemon (daemon ships inside the VSIX and is also runnable standalone — the same artifact later runs in docker/remote); Vite for webview; Vitest everywhere.

### Domain model (protocol package)
- `Session { sessionId, project (real path), title, status, origin: 'vsagent'|'external', liveness: 'attached'|'observed'|'cold', model, gitBranch, worktreePath, lastActivityAt, contextUsage, parentSessionId? }`
- `SessionStatus = running | needs-input | idle | done | error | unknown`
- `ChatItem` discriminated union: user, assistant-text, thinking, tool (with paired result + optional diff view), subagent (nested items), compaction, system, permission-request. The daemon reduces transcript lines/SDK events to ChatItems; the webview never parses JSONL.
- `Runner` interface (the codex/remote seam): `start/send/interrupt/setModel/respondPermission` + event emitter (`item-delta`, `item`, `status`, `result`, `exit`).

### Daemon
- Lifecycle: extension checks `~/.vsagent/daemon.json` ({port, token, pid, procStart, version}); spawns detached (`unref()`) if stale — survives VS Code quit because SDK query() loops live here. Idle self-exit after N hours with no runners and no clients; refuses to exit mid-turn. Version handshake + `shutdownWhenIdle` migration on skew. launchd install is M3.
- Transport: one HTTP server on 127.0.0.1 random port; `WS /rpc` JSON-RPC 2.0 both directions; bearer token (0600 file). Remote later = same protocol over ssh forward/wss.
- RPC (M1): `projects.list`, `sessions.list`, `sessions.subscribe/unsubscribe` (snapshot + `chat.append/delta/replace` notifications with cursors), `sessions.resume`, `sessions.send`, `sessions.interrupt`, `permissions.respond`, `daemon.status` (incl. authRequired).
- ClaudeSdkRunner: one long-lived `query()` per attached session fed by an async-iterable input queue (multi-turn without re-invoking); `canUseTool` parks a promise keyed by requestId → `permission.request` event → resolved by `permissions.respond`; configurable deny-on-timeout so a headless daemon never hangs.
- Dual rendering source, single reducer: live sessions render from SDK stream events; cold/observed sessions from the transcript indexer; swap at a byte-offset boundary on attach. Identical output via shared `reduce.ts`.
- Observer: fs.watch (+poll fallback) over `~/.claude/sessions/`, `daemon/roster.json`, `jobs/*/state.json`, `daemon-auth-status.json`. Single prioritized `deriveStatus()`: authRequired → our runner state → live pid entry (procStart-validated) → job state → cold transcript tail. One live driver per session: `sessions.resume` refuses if an external process is currently busy on it.
- Indexer: per-transcript `{path, inode, bytesRead}` persisted under `~/.vsagent/index/`; cold subscribe loads last-N items by backward block scan from EOF; "load earlier" pages back; inode/size change → rescan. No code path ever reads a whole transcript.
- Backpressure: coalesce deltas on a 30–50ms flush timer; on WS bufferedAmount pressure drop deltas and send authoritative `chat.replace`.

### Extension + webview
- Tree view (own activity-bar container): Projects → Sessions sorted by activity, status badges (spin=running, yellow=needs-input, green=idle, gray=done, red=error), context menu (Resume, Open Chat, Reveal Transcript, Copy id); auth-required warning banner.
- Chat: WebviewPanel per session (retainContextWhenHidden), React + `@tanstack/react-virtual` variable-size list with stick-to-bottom controller; VS Code theme variables for native look; markdown via marked + shiki, sanitized.
- Blocks, all collapsible: ThinkingBlock (collapsed to first line); ToolBlock with per-tool renderers — Bash (terminal-styled stdout/stderr), Read (file link), Edit/Write (inline diff from `structuredPatch` + "Open diff"), Task → SubagentBlock (nested streaming items, agentType/model badge), TodoWrite (checklist); compaction divider.
- File links postMessage → `showTextDocument`; diffs via a `TextDocumentContentProvider` (scheme `vsagent-fh`) serving before-content from file-history through the daemon → `vscode.diff`.
- Composer: textarea + suggestion popover. `/` → slash commands (daemon `commands.list` merging built-ins + `.claude/commands` + skills; the SDK init message's `slash_commands` array is the live source when attached). `@` → file completion via `vscode.workspace.findFiles` on the extension side. Enter sends, Shift+Enter newline, Esc interrupts.
- Permission UX: inline PermissionCard above composer (Allow / Deny with message; Allow-always in M2) + toast when panel hidden + tree badge; pending requests re-emitted on resubscribe so they survive reconnects.

## Milestones

### M1 — full chat loop (ordered, individually testable)
1. Scaffold: workspace, five packages, builds, vitest, F5 launches empty extension.
2. transcript core: parser + parentUuid tree + store; demo CLI prints real projects/sessions/titles.
3. `reduce.ts` → ChatItems (tool pairing, toolUseResult merge, subagent stitch, compaction); golden tests from real transcripts.
4. Tail-loading + incremental indexer + fs watch; perf test: synthetic 300MB file tail-loads <200ms.
5. Daemon skeleton: WS JSON-RPC, token auth, `projects.list`/`sessions.list`, `daemon.status`; fixture claude-dir via env override (`VSAGENT_CLAUDE_DIR`) built in from day one.
6. Extension client + tree with cold statuses; spawn-or-connect + reconnect backoff.
7. Read-only chat webview: subscribe → snapshot → virtualized rendering, collapsible blocks, file links, vscode.diff. e2e: open a real old session.
8. ClaudeSdkRunner: resume + send + streamed deltas end-to-end (thinking, tools); `@live` opt-in integration test driving a real short session in a temp repo, plus FakeRunner for offline tests.
9. Permission round-trip incl. deny and timeout paths.
10. Live status merge (Observer): external terminal sessions show running/idle/needs-input; auth_required banner.
11. Composer polish: slash + @ autocomplete, interrupt, send-while-running queueing.
12. Hardening: delta coalescing, idle-exit + version handshake, cursor resync on reconnect, error surfacing.

M1 exit criteria (manual e2e): list real sessions → open a 100MB+ transcript fast → resume → send → watch tools stream → approve a permission → quit VS Code mid-turn → reopen → session completed in background with correct status.

### M2
New-session UI (cwd, model, permissionMode, allowedTools and other per-session CC options); worktree create/list/prune/merge (`<repo>/.claude/worktrees/<short-id>-<slug>`, CC + vibe-kanban conventions) with tree badges; fork from message (fork-point aware), mid-session `setModel`, context meter (`getContextUsage()` / last-usage sum), per-session config panel (read CC settings chain, our overrides in start opts — never write `~/.claude.json`); pagination; recent-activity quick-pick from history.jsonl.

### M3
`claude-cli` stream-json runner as parity check/escape hatch; codex runner spike behind the Runner interface; remote daemon over ssh port-forward (zero protocol change) then wss+auth; launchd install; live terminal-session adoption via `/tmp/cc-socks` doorbell; auto-respawn/backoff per the agent-dispatch lifecycle doc; usage aggregation views (honest "tokens used today/session", not fake quota-remaining); web client package reusing webview + protocol.

## Testing
- transcript: golden fixture corpus generated by a checked-in scrubber (redacts content, preserves structure) covering forks, compaction, subagents, huge lines, partial trailing lines; property test: parser never throws on arbitrary JSON (unknown types pass through renderable-as-raw).
- daemon: in-process integration tests against fixture claude-dir; FakeRunner for streaming/permission/backpressure; small `@live` suite (VSAGENT_LIVE=1) with real CC.
- webview: testing-library component tests on golden ChatItems + a fixture gallery page for eyeball QA in both themes.
- extension: @vscode/test-electron smoke (activate, tree, open chat, snapshot).

## Key risks
1. Undocumented schema drift across CC versions → zod `.passthrough()`, unknown lines render as collapsed raw JSON (never crash), scrubber makes re-baselining cheap; SDK-first keeps drift impact on cold rendering only.
2. SDK behavior gaps (interrupt mid-tool, resume with pending tool_use, subagent partials) → `@live` characterization tests pin behavior; Runner abstraction from M1 makes the CLI-runner swap local.
3. 250MB transcripts → backward tail-load + offsets from M1 step 4; CI perf fixture.
4. Permission round-trip failure modes (panel closed, daemon restart) → pending requests persisted and re-emitted; deny-on-timeout; status self-heals on resync.
5. auth_required/credential expiry → single global state, banner with "run `claude` to re-authenticate"; we never touch credentials.
6. Status races (PID reuse, dual drivers) → procStart validation, one prioritized deriveStatus, one-live-driver rule.

## First critical files
- `packages/protocol/src/rpc.ts`, `packages/transcript/src/reduce.ts`, `packages/daemon/src/runners/claude-sdk.ts`, `packages/daemon/src/sessions.ts`, `packages/webview/src/components/MessageList.tsx`
