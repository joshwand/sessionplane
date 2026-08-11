# The Backlog

Ordered; from the plan's milestone breakdown. M1 is complete.

## M2 (current)

1. ~~File-history diff viewer~~ — done (fe3de41), human-verified 2026-08-10.
2. ~~New-session creation UI~~ — done (61f6800), simplified per Alex (3f30cce): recent-projects pick then checkout-or-worktree; no model/mode prompts.
3. ~~Permission mode switching~~ — done (61f6800): composer dropdown, `sessions.setPermissionMode` RPC. Follow-up open: the dropdown always starts at "default"; it does not yet read the session's actual mode from `permission-mode` transcript markers.
4. Worktree support: create is done (3f30cce, part of the new-session flow; branches from current HEAD, `worktree.baseRef` handling pending). Remaining: list/prune/merge, tree badges, grouping worktree sessions under the parent repo project, per-project always/never/ask worktree preference for new sessions.
5. Fork from message (fork-point aware; CLI `--fork-session`, SDK `forkSession`).
6. Mid-session `setModel`; context meter (`getContextUsage()` / last-usage sum).
7. Per-session config panel (read CC settings chain; our overrides go in start options — never write `~/.claude.json`).
8. Pagination ("load earlier" in chat); recent-activity quick-pick from `history.jsonl`.

### Bugs / gaps (found dogfooding 2026-08-10; slot before the design items)

- B1. Tool prompt UI in the chat panel — AskUserQuestion and ExitPlanMode (plan approval) render nothing usable; Alex had to answer in a terminal, and two plan-approval requests timed out unseen. Render the question set (headers, options, multiSelect, "Other" free text) and the plan-approval prompt, and send the answer back.
- B2. Expanded-item overflow — an expanded transcript item (tool fold, diff hunk, etc.) at the end of the chat extends under the composer, hiding the last lines. Bottom scroll inset must account for the composer and any prompt bar above it.

### Agent Hub design items (from the Claude Design doc; ordered, sidebar first)

Mockups: https://claude.ai/design/p/PROJECT_ID — surviving lineage is 4a (sidebar), 5b/5c (session view, three-lane model), 2c (composer), 3b (subagent detail); 1c dropped, 1d un-iterated (see Open questions).

- D1. Status-first session rows — status dot + word (running / needs you / done / failed / idle), relative time, branch glyph, third-line activity subtitle ("✎ current file", "Waiting 4m · approve 3 file edits", "+312 −44 · 7 files"). Muted palette from mock 3a: running `#8fb4d8`, needs-you `#c9a95e`, done `#8fae8c`.
- D2. Project-grouped tree — folder-glyph project header with path and active count; Pinned and Today groups; other-projects footer rows with needs-you counts.
- D3. Filter row — search input plus scope chips: Active / This workspace / All.
- D4. Session pinning.
- D5. Auto-archive group — collapsed with count; heuristic from the mock: runs under 2 turns, no edits, older than a day.
- D6. Tasks nested under their session row — expandable chevron only when the session has tasks; task rows show kind (SUB/SH/BG) and live metrics. Subagent/tool tasks only in M2; detached jobs arrive with the M3 substrate.
- D7. Delegated fold — tool-call groups and subagents collapse inline in the transcript where they happened ("Explored the transcript protocol · 11 steps · 14s · grep, read, bash"); per-subagent open; "blocks the reply" tag while the turn waits on it; dies with the turn.
- D8. Blocking bar at the composer edge — permission prompts (including subagent-raised ones), plan approval, diffs waiting on Keep. Anchor the existing permission cards (item 3, done) here rather than duplicating them. B1's prompt UI belongs here too.
- D9. Subagent expanded view (mock 3b) — phased detail with its own scroll, stat strip (steps, tokens, files read/edited), Open as session, Follow output, Cancel, "Parent resumes when this returns."
- D10. Session header metrics — ctx tokens, spend, elapsed, Changes N button. Overlaps item 6's context meter — cross-reference, don't build twice.
- D11. Plan card — checklist with ✓ / ◐ / ○ states and "M of N done".
- D12. Inline result cards — diff cards with `+N −M`, Open diff, Keep, expandable hunk (the diff viewer from item 1 does the heavy lifting; this is the inline-card presentation); test-result cards with pass/fail counts, exit code, failure excerpt, "Show N lines".
- D13. Live status line — spinner + current operation + elapsed at the transcript tail.
- D14. Stop → "Interrupt turn" — rename and scope the stop control to interrupting the turn, distinct from stopping detached jobs (M3).
- D15. Message queueing — replies typed mid-run queue in order and send when the turn yields; send button becomes "Queue ⏎"; queue stack with numbered items, remove, clear, attachment-bearing entries.
- D16. Attachments and mentions — @-mention tokens for files and branches, image/file/editor-selection chips, pasted-blob cards with preview/expand, "+Nk attached" token accounting.
- D17. Composer controls — model picker and mode picker in the composer footer with live "Nk / 200k · $X". Overlaps item 3 (mode dropdown, done — starts-at-default follow-up open) and item 6 (setModel) — cross-reference.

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

- 2026-08-10: F5 launch fixed (env scrub + `--disable-extensions`, b1a212a); diff viewer + live permission round-trip test (fe3de41); new-session creation + permission mode switching (61f6800). Human-verified: F5, sessions tree, chat panel, diff viewer, permission approve/deny.
