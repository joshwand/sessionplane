# The Backlog

Historical snapshot, retained for decisions and measurements. Current task status and
remaining work live in `.backlog/` (use the CLI); the headings and open/completed
claims below are not the current queue. See projectScope.md for the reconciled scope.

Ordered from the plan's milestone breakdown. M1 and M2 are complete.

When Alex says to record something for later, record it and stop: do not spend tokens or context investigating it. Keep the observation and date, decisions taken, failed approaches and why, and expensive measurements. Omit anything a quick grep regenerates; line numbers and constants rot. Add new items to Triage, then offer to explore or schedule them before starting new work.

When an item is fixed or done, move it to Done and reduce it to its outcome, date, and merge. Do not leave completed entries in active sections.

## Triage (inbox)

New raw items land here; sequencing moves them into Next up.

- B47. bug: running subagents do not appear in the sidebar until ended. B17 (sidecar rows) and B30 (the session's own status word) are both fixed now, and B30 turned out to be a real distinct bug rather than the same one — so the remaining question is only whether the live behaviour is right. Close after Alex verifies it live.
- B50. bug: sidecar-derived task rows lack token figures, the common case. `TaskSummary.tokens` is only produced by a live runner; cold rows omit it. `ChainSummary.tokens` recovered exact values for 342 of 419 real sidecars. Likely daemon work in `ColdTaskCache`; decision needed because it adds a JSONL read per subagent to the cache’s current one-stat-per-session budget.
- B51. bug: an interactive terminal `claude` session writes no `~/.claude/sessions/<pid>.json`, only a transient key. Verified 2026-08-21 through a real TUI turn; `claude -p` writes a record with no status. Therefore an observed terminal session can never show `running`; this is absence, not B25 latency. Relevant to B47 and the observer lane.
- B58. :bug: :sidebar: tool runs ("RUN") should not show in sidebar. only sessions and subagents should be shown in sidebar tree.
- B59. need to be able to expand RUNNING bash commands to see what's executing
- B60. :enh: :session: run bash cmd through tiny model to summarize what it's doing in the available space 
- B61. missing-- extension/workspace preferences! default model/permissions, etc.



## Next up (sequenced with Alex 2026-08-17)

No decided cross-lane order among B22 (acceptance test for live-tailing subagents), B26/DP2 (editor lifetime vs agent lifetime), B36 (per-session read/unread status), the Codex parity epic, and the M3 substrate (web client, remote sessions, detached agents). Still unscheduled: B5 (composer-to-transcript lag), B6 (Alex's observed-live-subagent acceptance check), B8 (rename a worktree session's directory and branch once it gains a real title), B41 (send a message to a subagent before its next turn), and B42 (edit a plan in VS Code).

- B22. Acceptance test: live-tail/view subagents from the session and tree view.
- DP2 / B26. Editor lifetime vs agent lifetime: design with Alex before implementation. First deliverable: allow force-backgrounding an agent session so an EDH can detach.

## Later (unscheduled)

- B36. enh: per-session read/unread status owned by vsagent. Kept separate from archive and filtering.
- B41. enh: explicitly send a message to a subagent before its next turn.
- B42. enh: edit a plan in VS Code.
- M2 follow-ups: honor `worktree.baseRef`; key worktree preferences by repo rather than exact cwd; verify pagination beyond the 8 MB gate before changing it; persist the message queue; and carry file history into forked sessions.

## Open bugs, not yet sequenced

- B4/B6. Historical subagent rows and navigation were built by DP1-c; Alex’s observed-live-subagent acceptance check remains. A settled sidecar is necessarily read-only.
- B5. bug: noticeable lag from Enter to the composer message appearing in the transcript. No local echo; measure the round trip before choosing a fix. Do not simply lower the machine-wide watcher polling default; an optimistic echo must coexist with the queue state machine and virtualized height measurement.
- B8. enh: when a worktree session gains its real title, consider renaming its directory and branch. Needs decisions for collisions, pushed branches, and open editor/terminal paths.



## M3

### Web client + remote sessions

Design: `../knowledgeBase/designs/web-remote-mvp.md`.

1. Remote tier 0: add a connect-to-host:port-plus-token client entry point.
2. Web client MVP: browser transport and pump, additive `files.read`, static daemon serving, responsive CSS.
3. Remote tier 1: configurable bind, Tailscale transport, durable token, daemon roster, and headless lifecycle fixes.

Landing `worktree-sidebar-webview` first gives the web client browse plus chat. Target: cloud box plus phone browser.

### Detached agents/subs/jobs

- B27. enh: a live, real-time composer eyebrow for running agents, shells, backgrounds, and detached work. Scope it with the substrate.
- Detached-job substrate: daemon-owned shells/watchers that survive turns; spawn/list/stop, buffered output and unread watermark, agent sampling, and user-process adoption. Requires an RPC design review with Alex.
- Detached dock: collapsed status chips and unread badge; expanded live tail, sampling state, feed-to-agent, stop/open-terminal, and provenance.


## Codex parity (scoped with Alex 2026-08-22)

Design: `../knowledgeBase/designs/codex-parity.md`. Target is core-loop parity with
graceful absence, not feature-for-feature equivalence. Increments C0-C13 are sequenced in
the design; each merges before the next starts. Five decisions await Alex (cost readout,
fork, skew policy, search merge, not-installed presentation).

- C0-C1 foundations: vendored `generate-ts` bindings plus version guard; one shared
  long-lived app-server replacing the per-call child spawn; catalog distinguishes
  not-installed from signed-out from empty.
- C2-C4 turn loop: incremental feed, all 18 `ThreadItem` types, every server-request kind.
- C5-C11 features: attachments, approval/sandbox mapping, token accounting, backward
  paging, search, subagent lanes, removal events.
- C12-C13: hide every Claude-only affordance for Codex sessions; live test against a real
  `codex` binary plus Alex's EDH acceptance.

## Open questions

**Awaiting Alex, from the 2026-08-22/23 batch.** Nothing is blocked on these; each is a
choice already made one way that he may reverse.

- B43 search, five: (1) the “This workspace” chip resolves to `sessionIds`, not the design
  doc's `projectPath`, because exact-match `projectPath` excludes worktree sessions and
  cannot express multiple open folders — the deviation wants sign-off and a design-doc
  line; (2) increment 4 walks the paging chain back from the tail, so a distant hit can
  spend the whole 16 MB budget and fail with a banner where a direct seek on the hit's own
  cursor would land in one page; (3) the ready-before-subscribe race that can drop a jump,
  shared with `openSubagent` — one shared fix or an accepted rare window; (4)
  `SidebarSearch.fields` is write-only outside tests, kept for parity with `scope`; (5) a
  session with exactly `maxHitsPerSession` hits shows a cap note that may not be true
  truncation.
- B40 queued-message edit, three: editing REPLACES the composer draft and requeues the
  displaced one behind the rest (rather than merging or refusing); no edit affordance on
  the in-flight row, which is what makes the race argument hold; and the pencil glyph
  itself, a first pass.
- B30: elevation covers only `idle`, never `error`/`exited`. A crashed driver with a
  sidecar still being written stays reported as dead.
- B50 needs a cost decision before it can start — see its Triage entry.

- Quota display: no official API. Show real token totals unless Alex approves use of the third-party, stale `~/.claude/.search-index/usage.db`.
- 1d attention-ordered multi-agent board needs another design pass.
- The daemon does not yet distinguish delegated turn-scoped work from detached persistent work; Alex must set the M3 sequencing.
- Deferred M2 decisions: ExitPlanMode permission inference; models-list fallback/cache; setModel persistence; queue-versus-immediate sends while a session needs input; spend-readout wording; permission-mode provenance.
- Editor lifetime: an EDH restart killed an integrated-terminal agent because it was the terminal’s parent, not a vsagent fault. The wider design question remains: which agent processes may outlive the editor, how adoption works, and how users learn a process died mid-work.
- D-series scope cuts: diff-card Keep needs revert; mention search does not honor `.gitignore`; tool-result images and fetch-on-demand remain unsupported; restoring D7’s “blocks the reply” tag needs async/sync classification and turn boundaries.
- Mention search deliberately ignores window `files.exclude`/`search.exclude`, does not follow symlinks, and returns no results when the session cwd is gone. These are current product behaviors, not regressions; change them only with an explicit UX decision.
- Existing-worktree picker: “Main checkout” from a worktree means the repo root, avoiding nested worktrees. A stored always/never preference bypasses the picker; users need `vsagent.resetWorktreePreference` to rediscover it.


### Codex-native, deferred out of the parity epic

Filed 2026-08-22, none started. Codex exposes capabilities Claude Code has no equivalent
for; parity comes first.

- B52. `thread/fork` and `thread/rollback`: native fork and rewind. Fork is currently
  hidden rather than built; promoting it into the parity epic is an open question.
- B53. `item/plan/delta` and `turn/diff/updated`: stream plan updates and turn diffs onto
  the existing plan-card and diff-card UI. `turn/diff/updated` is also the eventual
  replacement for the Claude-only file-history diff viewer on the Codex side.
- B54. `thread/archive`, `thread/delete`, `thread/name/set`: overlaps B37, now done (archive
  sessions) and would arrive for Codex before Claude.
- B55. Codex skills as the slash-command analogue (`skills/list`), and `~/.codex/history.jsonl`
  as the prompt-history analogue.
- B56. Realtime voice, guardian approvals, `codex cloud` tasks, `--output-schema`, OSS and
  local-provider model routing. No Claude analogue; scope only if Alex wants them.



## Done and merged

Completed entries are compact by design; implementation history is in git.

- DP1 state refresh — 2026-08-17/18: B10 stale-marker chains, B11/B23 sidecar refresh, and B4/B6 cold task rows. B10 merge 449353d; feed watcher merge 9aa03ac; cold-task wiring merge 87ef9a7.
- B44 — 2026-08-20, 7e1301b: unified sidecar byte-window resolution.
- B45 — 2026-08-20, af77187: shared AskUserQuestion parsing from protocol.
- B46/B24 — 2026-08-21, 85595ae and 4f20ac4: subagent token display and readable lane overflow. B50 tracks the remaining cold-row token gap.
- B48 — 2026-08-20, 719b840: cwd-relative mention search through daemon `files.search`.
- B49 — 2026-08-21, 4934b96: restored faint-text AA contrast.
- B17/B16 — 2026-08-18/19, f70a276 and 772a435: live sidecar promotion/follow and accurate live duration. Live verification remains under B47/B22.
- B43 — 2026-08-19/23, complete: search all session transcripts, five increments — matching, daemon `SearchService` + `sessions.search`, sidebar results mode (26f8b64), jump-to-hit (17bfa72), tool-output/thinking toggles (f143282). Design: `../knowledgeBase/designs/transcript-search.md`. No persistent index; a stat-validated in-memory extract cache. Measured: 793 transcripts / 779 MB, warm pure-Node scan 0.9 s; `~/.claude/.search-index/` is not a usable source. The pre-filter is field-agnostic by construction, so a field toggle cannot desync it from the matcher. Five decisions await Alex, listed under Open questions.
- B37 — 2026-08-23, merge 2273b66: manual archive of sessions, layered on the existing auto-archive heuristic, with archive/unarchive commands and an archive-all-in-project action. Built and merged by a peer session, not this one; suite verified on the merged tree at 1738 passed / 2 skipped. Nothing in it has run in an Extension Host yet — the live check is owed, alongside B47/B22.
- B57 — 2026-08-23, merge d585c84: a waiting tick no longer stomps a fresher record published mid-await. One unexplained `waiting-clock` test failure turned out to be a real bug, not a flake: the tick captured `lastPublished`, awaited `coldTasks.revalidate()`, then decorated the pre-await snapshot, and `decorate()` calls `remember()` unconditionally. Reproduced at 5–12% over ~65 loaded iterations before the fix; regression test fails deterministically against the reverted fix; orchestrator re-ran it 15x under CPU oversubscription after merge, 15/15 clean. The bug shape is recorded in theTechContext.md. `decoratedSession` has a narrower look-alike left unfixed on purpose — feeding it `lastPublished` would break sidecar demotion.
- B30 — 2026-08-23, merge 58be47e: a hosted runner no longer reports `idle` while its async subagents still run. `TaskTracker.hasRunningTasks()` plus a `status` getter elevating idle→running, deliberately never from `error`/`exited` so a dead driver cannot look alive. Confirmed a distinct bug from B51, with a repro; async subagents outliving their parent turn are the common case (corpus: 317 async vs 140 sync, gap p90 11.7 s). Two known nitpicks left alone: `interrupt()` does not settle the tracker, so status can read `running` transiently for a just-killed subagent; and `runnerStatusSince` dates “running since” from the real idle transition, not the elevation.
- B40 — 2026-08-23, 735747a: a pencil on a still-queued row pulls its text and attachments back into the composer and drops it from the queue. The queue is webview-only — the daemon never sees a message until release — so no RPC was added; Composer gained a `swapDraft` imperative handle. Race safety rests solely on the edit button unmounting when a row promotes to in-flight. Three UX choices await Alex's veto, listed under Open questions.
- B25 — 2026-08-22, merge c813b7b: status broadcasts reuse `lastPublished` while a runner is attached (detach still forces a disk read); store scans coalesce, stamp the cache at completion, and a `scanGeneration` guard keeps a pre-invalidate scan from stomping it. Accepted trade-off: an attached session's cold fields (title, branch, diffStat baseline) can lag while only status flaps arrive, until any store-reading path runs. `onObserverChange` still does one cache lookup per observed session per change — coalesced, no defect. Whether Alex's original report was a hosted session was never confirmed; a terminal session is B51 instead.
- B12/B13 — 2026-08-18/20, 55c079a and cf7b78d: runner errors are surfaced/logged; daemon refuses a live background driver safely.
- Brief A: B19–B21, B28–B29 — 2026-08-18, 2c3ad26: sidebar accessibility, failed-stop feedback, focus recovery, context actions, and expand/collapse.
- B31/B14 — 2026-08-19/21, 7f6e218 and 226e61a: linked-worktree grouping and existing-worktree picker.
- Brief C: B32–B35 — 2026-08-20, merged: sidebar running/status/branch presentation and tested theme contrast.
- B18/B15 — 2026-08-18, 57097e0 and 36268df: hide meta records; answer AskUserQuestion correctly from notification.
- B38 — 2026-08-19, c5e5892: Today session scope.
- B39 — 2026-08-21, 9dc0004 and a31723d: restore failed direct sends to the composer and provide global prompt history. Storage remains a future choice (`localStorage` versus `globalState`).
- B7 — 2026-08-21, 4394d51: chat tabs track session titles safely.
- B9 — 2026-08-21, eef28af: accessible source badges. Dark+/Light+ palette choice remains a design decision.
- Compact-boundary history — 2026-08-18, 4dd4aab: preserve history before `/compact`.

## Recent changes

- 2026-08-19: Alex verified the major 2026-08-18/19 build-out live. This was a coarse pass; item-specific live checks remain open.
- Older M2/D-series narratives were pruned. Durable store measurements live in `../knowledgeBase/reference/claude-store-facts.md`; implementation history lives in git.
