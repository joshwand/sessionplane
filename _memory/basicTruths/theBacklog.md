# The Backlog

Ordered; from the plan's milestone breakdown. M1 is complete.

## M2 (current)

1. ~~File-history diff viewer~~ — done (fe3de41), human-verified 2026-08-10.
2. ~~New-session creation UI~~ — done (61f6800), simplified per Alex (3f30cce): recent-projects pick then checkout-or-worktree; no model/mode prompts.
3. ~~Permission mode switching~~ — done (61f6800): composer dropdown, `sessions.setPermissionMode` RPC. Follow-up open: the dropdown always starts at "default" (it does not yet read the session's actual mode from `permission-mode` transcript markers) and also goes stale after plan approval, since there's no daemon-to-view mode push.
4. ~~Worktree support~~ — create done (3f30cce, part of the new-session flow). Remaining scope done (2a0d122), NOT yet human-verified in the Extension Development Host: daemon RPCs `worktrees.list`/`remove`/`merge` (protocol `rpc.ts`; error codes WorktreeDirty -32004, RepoDirty -32005, MergeConflict -32006, BranchNotMerged -32007); prunable (deleted-on-disk) worktrees survive list/remove and get `git worktree prune`; attached runners stopped before removal; branch deletion always `-d` (force only affects worktree removal, never branch deletion); `Session.repoRootPath` (protocol `types.ts`) set for worktree creates and recovered string-wise for cold sessions (worktreePath truncated to the worktree root for deep cwds); tree groups by `repoRootPath ?? project.rootPath` with a "worktree <branch>" badge and `worktreeSession` contextValue; commands `vsagent.worktrees` / `worktreeRemove` / `worktreeMerge` / `resetWorktreePreference`; per-project always/never worktree preference in globalState key `vsagent.worktreePreferences`. Deliberately NOT set: `repoRootPath` for plain (non-worktree) creates — it split/merged tree groups (adversarial review finding). Follow-ups not yet done: `worktree.baseRef` setting still unhandled (creates always branch from current HEAD); worktree preference is keyed by exact cwd rather than repo root, so subdirectory cwds of the same repo don't share a preference; `worktrees.list` sessionIds stored-transcript branch is untested.
5. Fork from message (fork-point aware; CLI `--fork-session`, SDK `forkSession`) — scoping in progress 2026-08-11.
6. Mid-session `setModel`; context meter (`getContextUsage()` / last-usage sum).
7. Per-session config panel (read CC settings chain; our overrides go in start options — never write `~/.claude.json`).
8. Pagination ("load earlier" in chat); recent-activity quick-pick from `history.jsonl`.

### Bugs / gaps (found dogfooding 2026-08-10; slot before the design items)

- ~~B1~~. Tool prompt UI in the chat panel — done (f27f42a), NOT yet human-verified against a live SDK session. `permissions.tsx` renders AskUserQuestion (header chips, radio/multiselect, Other free text) answered via allow + `updatedInput` carrying an `answers` map keyed by question text (multi-select joined ", "); contract verified against SDK 0.3.226 `sdk-tools.d.ts`. ExitPlanMode plan-approval card (markdown, Approve/Reject). `updatedInput` threaded webview bridge to chat-panel to existing PermissionResponse plumbing; daemon test asserts `updatedInput` reaches the runner.
- ~~B2~~. Expanded-item overflow — done (f27f42a), NOT yet human-verified in the EDH. Chat scroll container now ends above an in-flow dock; ResizeObserver re-pins bottom; stick-to-bottom keyed on virtualizer `getTotalSize()`.

### Agent Hub design items (from the Claude Design doc; ordered, sidebar first)

Mockups: https://claude.ai/design/p/PROJECT_ID — surviving lineage is 4a (sidebar), 5b/5c (session view, three-lane model), 2c (composer), 3b (subagent detail); 1c dropped, 1d un-iterated (see Open questions).

- D1. Status-first session rows — status dot + word (running / needs you / done / failed / idle), relative time, branch glyph, third-line activity subtitle ("✎ current file", "Waiting 4m · approve 3 file edits", "+312 −44 · 7 files"). Muted palette from mock 3a: running `#8fb4d8`, needs-you `#c9a95e`, done `#8fae8c`.
- D2. Project-grouped tree — folder-glyph project header with path and active count; Pinned and Today groups; other-projects footer rows with needs-you counts.
- D3. Filter row — search input plus scope chips: Active / This workspace / All.
- D4. Session pinning.
- D5. Auto-archive group — collapsed with count; heuristic from the mock: runs under 2 turns, no edits, older than a day.
- D6. Tasks nested under their session row — expandable chevron only when the session has tasks; task rows show kind (SUB/SH/BG) and live metrics. Subagent/tool tasks only in M2; detached jobs arrive with the M3 substrate.
- D7. Delegated fold — tool-call groups and subagents collapse inline in the transcript where they happened ("Explored the transcript protocol · 11 steps · 14s · grep, read, bash"); per-subagent open; "blocks the reply" tag while the turn waits on it; dies with the turn.
- D8. Blocking bar at the composer edge — permission prompts (including subagent-raised ones), plan approval, diffs waiting on Keep. Anchor the existing permission cards (item 3, done) here rather than duplicating them. B1's AskUserQuestion/ExitPlanMode prompt UI (done, not yet human-verified) is the card content this bar would anchor.
- D9. Subagent expanded view (mock 3b) — phased detail with its own scroll, stat strip (steps, tokens, files read/edited), Open as session, Follow output, Cancel, "Parent resumes when this returns."
- D10. Session header metrics — ctx tokens, spend, elapsed, Changes N button. Overlaps item 6's context meter — cross-reference, don't build twice.
- D11. Plan card — checklist with ✓ / ◐ / ○ states and "M of N done".
- D12. Inline result cards — diff cards with `+N −M`, Open diff, Keep, expandable hunk (the diff viewer from item 1 does the heavy lifting; this is the inline-card presentation); test-result cards with pass/fail counts, exit code, failure excerpt, "Show N lines".
- D13. Live status line — spinner + current operation + elapsed at the transcript tail.
- D14. Stop → "Interrupt turn" — rename and scope the stop control to interrupting the turn, distinct from stopping detached jobs (M3).
- D15. Message queueing — replies typed mid-run queue in order and send when the turn yields; send button becomes "Queue ⏎"; queue stack with numbered items, remove, clear, attachment-bearing entries.
- D16. Attachments and mentions — @-mention tokens for files and branches, image/file/editor-selection chips, pasted-blob cards with preview/expand, "+Nk attached" token accounting.
- D17. Composer controls — model picker and mode picker in the composer footer with live "Nk / 200k · $X". Overlaps item 3 (mode dropdown, done — still starts at "default" AND goes stale after plan approval since there's no daemon-to-view mode push) and item 6 (setModel) — cross-reference.

## M3 (not scoped with Alex yet — do not start)

`claude-cli` stream-json runner parity check; codex runner spike; remote daemon over ssh then wss; launchd install; live terminal-session adoption via `/tmp/cc-socks` doorbell; auto-respawn/backoff (agent-dispatch lifecycle doc); usage aggregation ("tokens used today", not fake quota); web client package.

Detached lane, deferred here per Alex (2026-08-10):

- Detached-job substrate (daemon): background shells/watchers owned by the daemon, surviving turns — spawn, list, stop, output buffering with an unread-by-agent watermark, "agent last sampled" tracking, adoption of user-started processes. Changes the RPC surface; goes to Alex before build.
- Detached dock (UI, on the substrate; mock 5c): collapsed one-line dock with chips and unread badge; expanded — live tail, sampling state ("240 unread", "last sampled 3m ago · 2 runs behind"), Feed to agent, Stop / Stop all, Open terminal, provenance ("started by you · adopted by this session").

## Open questions

- Quota display: no official API. Plan says show real token totals instead. `~/.claude/.search-index/usage.db` has numbers but is third-party and stale — using it needs Alex's sign-off.
- Daemon version skew: a running daemon serves old code until killed; the version handshake / `shutdownWhenIdle` migration from the plan is not built yet and keeps biting during development.
- 1d attention-ordered multi-agent board (needs-you first, inline Review/Allow/Reject): un-iterated design, needs another design pass before build. Related open threads from the doc's own next-steps: detached job finishing mid-turn, one-line dock collapse, applying the lane model to the sidebar tree.
- The lane model (mock 5a) implies the daemon distinguishes delegated (turn-scoped) from detached (persistent) work; the current daemon has no such notion. Sequencing against the rest of M3's runner/daemon work needs Alex's call.

## Recent changes

- 2026-08-11 (branch `worktree-kb-sdk-session-visibility`, commits f27f42a, 2a0d122): B1 (AskUserQuestion/ExitPlanMode prompt UI) and B2 (expanded-item overflow) done; remaining worktree-support scope (item 4: list/remove/merge, tree badges, worktree preference) done. All subagent-built, adversarially reviewed by an opus reviewer. Build + tests green (transcript 25, webview 19, daemon 36 passed / 2 live-skipped). NOT yet human-verified in the Extension Development Host; not yet merged to main.
- 2026-08-10: F5 launch fixed (env scrub + `--disable-extensions`, b1a212a); diff viewer + live permission round-trip test (fe3de41); new-session creation + permission mode switching (61f6800). Human-verified: F5, sessions tree, chat panel, diff viewer, permission approve/deny.
