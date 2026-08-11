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
