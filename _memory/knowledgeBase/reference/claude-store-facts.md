# ~/.claude storage facts (verified on disk, CC v2.1.227)

All read-only for us. Fuller context in `../designs/vsagent-plan.md`.

- Transcripts: `~/.claude/projects/<mangled-cwd>/<sessionId>.jsonl`. Mangling = every non-alphanumeric char → `-` (implemented as `mangleProjectPath` in `@vsagent/transcript`, verified against all on-disk project dirs). Lossy — real path comes from line `.cwd` or `~/.claude.json` `.projects`. Sizes p50 226KB / p90 1.2MB / max 251MB.
- Line types: `assistant`/`user`/`attachment`/`progress`/`system` + sidecar markers (`ai-title`, `custom-title`, `summary`, `last-prompt`, `mode`, `permission-mode`, `worktree-state`, `relocated`, `pr-link`, `file-history-snapshot/delta`, `queue-operation`; last-one-wins). `uuid`/`parentUuid` form a tree; multiple children = fork points; active leaf via `last-prompt.leafUuid`.
- Tool results arrive as user lines with sibling `toolUseResult`; Edit/Write include `structuredPatch` (ready-made diff hunks); large outputs spill to `<sessionId>/tool-results/`. Compaction = user line with `isCompactSummary: true`.
- Subagents: `<sessionId>/subagents/agent-<17hex>.jsonl` + `.meta.json`; link via toolUseId ↔ parent tool_use block.
- File history: `~/.claude/file-history/<sessionId>/<hash>@vN` holds full pre-edit contents; hash = first 16 hex of sha256(absolute file path). The `file-history-delta` marker's `messageId` equals the uuid of the assistant line containing the Edit tool_use; `backup.backupFileName` names the version file. Backup mtime ≈ edit execution time (after the tool_use line timestamp — approval delays can stretch the gap).
- Live status: `~/.claude/sessions/<pid>.json` (status busy|idle|waiting, `procStart` for PID-reuse guard, socket `/tmp/cc-socks/<pid>.sock`); `~/.claude/daemon/roster.json`; `~/.claude/jobs/<short8>/state.json` (`needs` = exact blocking question, `respawnFlags` = literal relaunch argv); `daemon-auth-status.json` `auth_required` must surface in UI.
- Context occupancy = last assistant usage sum (input + cache_read + cache_creation + output).
- Titles: custom-title (last wins) → ai-title → summary → first user prompt. `history.jsonl` = cheap cross-project recency with real paths.
- Worktree convention: `<repo>/.claude/worktrees/<name>`, branch `worktree-<name>`, settings `worktree.baseRef`.
- Gotchas: `~/.claude.json` is CC-owned and strictly read-only for us; default `cleanupPeriodDays` 30 deletes transcripts (surface it); files are 0600; per-dir `sessions-index.json` is stale/legacy — we build our own index.
- CLI visibility of SDK-created sessions (why vsagent sessions are hidden from `/resume` and `claude agents`, and why we accept that): see `cli-sdk-session-visibility.md`.

## Measured facts from the D-series builds (2026-08, expensive to regather)

Corpus scans over `~/.claude/projects` on a local development corpus (758-1278 transcripts depending on scan date) plus live API/SDK probes. Kept here after theBacklog.md's done-item detail was pruned (2026-08-17).

- Cost is never persisted to disk: a scan of all 758 transcripts (716MB, 161,433 records, 0 unparseable) found no cost-shaped key anywhere. Result messages carrying cost are an SDK stream type Claude Code does not write. Any spend figure derived from disk is impossible; daemon-observed spend is a floor on lifetime cost. The SDK's `total_cost_usd` is a running total (latest replaces, never sum).
- `create` tool results are not a diff-stat source: all 1,154 `type: 'create'` results across 1,249 transcripts carry `structuredPatch: []`. Treat a `Write` with a path as an edit when counting changes.
- `type: 'attachment'` records are IDE/hook telemetry, not media, and they echo the tool roster — so grepping a transcript for a tool name (e.g. "TodoWrite") massively overcounts. Parse blocks, don't grep. Real user attachments are inline content blocks on user records: 19 of 1,266 transcripts, 55 blocks (50 image, 5 pdf), all base64, no url/file sources, 16.5-501.5KB base64.
- The messages pipeline throws on nothing: a wrong media type is sniffed from bytes, a garbage payload bills a normal turn and gets a prose apology, an unknown block type returns assistant text starting "API Error: 400" under `subtype: success`. Validate before sending; nothing downstream distinguishes these from a real answer.
- An empty `{type:'text', text:''}` block in a user turn is the silent-400 shape; real Claude Code never writes one (0 occurrences in 34,840 user block-array records). An attachment-only turn is written as image block(s) alone.
- Image token cost ≈ width*height/750 (measured 253 actual vs 242 predicted); PDF cost cannot be estimated from bytes (tracks embedded fonts).
- The Agent tool is async per-call, not per-SDK-version: 317 async / 140 sync over 457 resolved calls; async tool_use→tool_result delta median 4.7s / p90 11.7s (sync median 119s). Any "blocks the reply" classification needs a per-call `launch` field, not a version check.
- Subagent identity: `task_progress.task_id == sidecar agentId` — the join for cancel (`Query.stopTask(taskId)`, proven live per-subagent on CLI 2.1.229) and transcript reads. Sidecar records carry the PARENT's sessionId, so a sidecar can never be resumed as a session — drill-in is read-only by construction. Sidecar `.meta.json` is missing for ~25% of sidecars; toolUseId reaches ~95% of cases via metadata-or-result-text combined.
- `~/.claude/todos/` is unusable as a data source: 459 files, 400 empty, two schema generations, zero of its 55 non-empty sessions still had a transcript on disk. TodoWrite tool_use calls in the transcript are the real source; each call restates the whole list (never a delta) and lists can shrink, so replace, don't merge.
- TodoWrite status vocabulary is exactly `pending | in_progress | completed`; entries are exactly `{content, status, activeForm}`.
- Test-output recognition base rate: of 14,815 Bash results, only 504 (3.4%) contain a recognizable test summary (pytest 329 / vitest 173 / jest 2).
- User-turn counting must reject meta records, injected command wrappers (`<command-name>`, `<local-command-*>`, `<bash-*>`, `<command-message>`, `<task-notification>`, `<system-reminder>`, `<user-prompt-submit-hook>`), and interrupt markers — over 465 transcripts this moved under-2-turn sessions from 308 to 405 with no count increasing.
- Newer CLI versions write subagent conversations ONLY to sidecar files — parent transcripts hold zero `isSidechain` records. Designs expecting inline sidechain records are working from the older shape.
