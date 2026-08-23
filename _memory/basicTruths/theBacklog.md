# The Backlog

Ordered from the plan's milestone breakdown. M1 and M2 are complete.

When Alex says to record something for later, record it and stop: do not spend tokens or context investigating it. Keep the observation and date, decisions taken, failed approaches and why, and expensive measurements. Omit anything a quick grep regenerates; line numbers and constants rot. Add new items to Triage, then offer to explore or schedule them before starting new work.

When an item is fixed or done, move it to Done and reduce it to its outcome, date, and merge. Do not leave completed entries in active sections.

## Triage (inbox)

New raw items land here; sequencing moves them into Next up.

- B43. feat: search all session transcripts. Design: `../knowledgeBase/designs/transcript-search.md`. Measured 2026-08-19 on Alex's machine: 793 transcripts / 779 MB; warm pure-Node scan 0.9 s. Decision: no persistent index; use a stat-validated in-memory extract cache in the daemon. `~/.claude/.search-index/` is not a source: `usage.db` has no text and `search.db` is stale (541 sessions vs 793 on disk). Increments 1–3 are done (increment 3 merged 26f8b64, 2026-08-22: sidebar results mode end to end, resumed from the salvaged patch); increment 4 (jump-to-hit) merged 17bfa72 2026-08-23; only increment 5 (toggles) remains. Increment 4 reuses `openSession`’s existing path with an optional `jump` field rather than adding RPC surface, and walks the existing paging chain backwards from the tail to find the record, bounded by a 16 MB budget with an error banner when it runs out. Two questions for Alex: whether that tail-walk is acceptable for distant hits or wants a direct seek on the hit’s own cursor; and whether the pre-existing ready-before-subscribe race (shared with `openSubagent`) deserves one shared fix. Decisions awaiting Alex: the “This workspace” chip resolves to sessionIds rather than the design doc’s projectPath (deliberate — exact-match projectPath would exclude worktree sessions and cannot express multiple folders); plus the remaining design-doc decisions. Known soft spots, accepted in review: a session with exactly maxHitsPerSession hits shows a cap note that may not be true truncation; Sidebar.tsx’s search keyboard wiring has no component-level test (pure logic and host round trip are covered).
- B52. flaky test, unresolved: `packages/daemon/test/waiting-clock.test.ts` → “never re-sends a field older than what a client already received” failed once (1865 ms) on the first full-workspace run after merging B43 increment 4, then passed 7/7 across isolated, full-daemon, and full-workspace re-runs. NOT confirmed unrelated: the assertion is about stale field republication, which is exactly what B25 changed (lastPublished reuse while a runner is attached). Treat as a real suspect, not a flake, until someone reproduces it under load or proves the timing is independent of B25.
- B47. bug: running subagents do not appear in the sidebar until ended. Expected fixed by B17/B30; close after Alex verifies it live.
- B50. bug: sidecar-derived task rows lack token figures, the common case. `TaskSummary.tokens` is only produced by a live runner; cold rows omit it. `ChainSummary.tokens` recovered exact values for 342 of 419 real sidecars. Likely daemon work in `ColdTaskCache`; decision needed because it adds a JSONL read per subagent to the cache’s current one-stat-per-session budget.
- B51. bug: an interactive terminal `claude` session writes no `~/.claude/sessions/<pid>.json`, only a transient key. Verified 2026-08-21 through a real TUI turn; `claude -p` writes a record with no status. Therefore an observed terminal session can never show `running`; this is absence, not B25 latency. Relevant to B47 and the observer lane.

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

### Codex-native, deferred out of the parity epic

Filed 2026-08-22, none started. Codex exposes capabilities Claude Code has no equivalent
for; parity comes first.

- B52. `thread/fork` and `thread/rollback`: native fork and rewind. Fork is currently
  hidden rather than built; promoting it into the parity epic is an open question.
- B53. `item/plan/delta` and `turn/diff/updated`: stream plan updates and turn diffs onto
  the existing plan-card and diff-card UI. `turn/diff/updated` is also the eventual
  replacement for the Claude-only file-history diff viewer on the Codex side.
- B54. `thread/archive`, `thread/delete`, `thread/name/set`: overlaps B37 (archive
  sessions) and would arrive for Codex before Claude.
- B55. Codex skills as the slash-command analogue (`skills/list`), and `~/.codex/history.jsonl`
  as the prompt-history analogue.
- B56. Realtime voice, guardian approvals, `codex cloud` tasks, `--output-schema`, OSS and
  local-provider model routing. No Claude analogue; scope only if Alex wants them.

## Next up (sequenced with Alex 2026-08-17)

No decided cross-lane order: B25, B22, B26/DP2, B36–B37, and the M3 substrate. B5, B6, B8, B30, and B40–B42 remain unscheduled investigations or enhancements.

- B22. Acceptance test: live-tail/view subagents from the session and tree view.
- DP2 / B26. Editor lifetime vs agent lifetime: design with Alex before implementation. First deliverable: allow force-backgrounding an agent session so an EDH can detach.

## Later (unscheduled)

- B36. enh: per-session read/unread status owned by vsagent. Kept separate from archive and filtering.
- B37. enh: archive sessions.
- B41. enh: explicitly send a message to a subagent before its next turn.
- B42. enh: edit a plan in VS Code.
- M2 follow-ups: honor `worktree.baseRef`; key worktree preferences by repo rather than exact cwd; verify pagination beyond the 8 MB gate before changing it; persist the message queue; and carry file history into forked sessions.

## Open bugs, not yet sequenced

- B4/B6. Historical subagent rows and navigation were built by DP1-c; Alex’s observed-live-subagent acceptance check remains. A settled sidecar is necessarily read-only.
- B5. bug: noticeable lag from Enter to the composer message appearing in the transcript. No local echo; measure the round trip before choosing a fix. Do not simply lower the machine-wide watcher polling default; an optimistic echo must coexist with the queue state machine and virtualized height measurement.
- B8. enh: when a worktree session gains its real title, consider renaming its directory and branch. Needs decisions for collisions, pushed branches, and open editor/terminal paths.
- B30. bug: sidebar status when a session has running subagents. Diagnosed 2026-08-23 with a verified repro; do not re-derive. Alex confirmed by hand it was NOT fixed by the live-sidecar promotion, and it is a distinct third mechanism, NOT an instance of B51. HOSTED sessions only: `ClaudeSdkRunner.consume()` sets `idle` on the SDK `result` message and `settleRunning()` forces still-running task rows to `stopped`; when an async subagent then emits `task_progress`, the tracker's `swept` set correctly revives the TASK ROW to `running`, but nothing re-elevates the RUNNER's own status, because `TaskTracker.apply()` is wired to `onTasksChanged` and never to `onStatus`. The stale `idle` flows through `mapRunnerStatus` → `decorate()` into `Session.status`, so the session row reads idle while its own subagent row pulses running. Repro driving `consume()` with [task_started, result, task_progress] confirmed the task row goes `running` while `onStatus` never fires again. This is the common case, not an edge: the corpus has 317 async vs 140 sync Agent calls, async gap median 4.7 s / p90 11.7 s. Fix is confined to `packages/daemon/src/runners/` (`tasks.ts` gains `hasRunningTasks()`, `claude-sdk.ts`'s status getter elevates idle→running when it is true); `publishRunnerFacts` already re-reads `runner.status` on every `onTasksChanged`, so no new event plumbing is needed. The sidebar needs no change — it renders whatever status the daemon sends. OBSERVED sessions are governed by B51 instead; whether CC's own job-status writing has a parallel defect during subagent execution was not investigated.

## M3

### Web client + remote sessions

Design: `../knowledgeBase/designs/web-remote-mvp.md`.

1. Remote tier 0: add a connect-to-host:port-plus-token client entry point.
2. Web client MVP: browser transport and pump, additive `files.read`, static daemon serving, responsive CSS.
3. Remote tier 1: configurable bind, Tailscale transport, durable token, daemon roster, and headless lifecycle fixes.

Landing `worktree-sidebar-webview` first gives the web client browse plus chat. Target: cloud box plus phone browser.

### Detached lane

- B27. bug: a live, real-time composer eyebrow for running agents, shells, backgrounds, and detached work. Scope it with the substrate.
- Detached-job substrate: daemon-owned shells/watchers that survive turns; spawn/list/stop, buffered output and unread watermark, agent sampling, and user-process adoption. Requires an RPC design review with Alex.
- Detached dock: collapsed status chips and unread badge; expanded live tail, sampling state, feed-to-agent, stop/open-terminal, and provenance.

## Open questions

- Quota display: no official API. Show real token totals unless Alex approves use of the third-party, stale `~/.claude/.search-index/usage.db`.
- 1d attention-ordered multi-agent board needs another design pass.
- The daemon does not yet distinguish delegated turn-scoped work from detached persistent work; Alex must set the M3 sequencing.
- Deferred M2 decisions: ExitPlanMode permission inference; models-list fallback/cache; setModel persistence; queue-versus-immediate sends while a session needs input; spend-readout wording; permission-mode provenance.
- Editor lifetime: an EDH restart killed an integrated-terminal agent because it was the terminal’s parent, not a vsagent fault. The wider design question remains: which agent processes may outlive the editor, how adoption works, and how users learn a process died mid-work.
- D-series scope cuts: diff-card Keep needs revert; mention search does not honor `.gitignore`; tool-result images and fetch-on-demand remain unsupported; restoring D7’s “blocks the reply” tag needs async/sync classification and turn boundaries.
- Mention search deliberately ignores window `files.exclude`/`search.exclude`, does not follow symlinks, and returns no results when the session cwd is gone. These are current product behaviors, not regressions; change them only with an explicit UX decision.
- Existing-worktree picker: “Main checkout” from a worktree means the repo root, avoiding nested worktrees. A stored always/never preference bypasses the picker; users need `vsagent.resetWorktreePreference` to rediscover it.

## Done and merged

Completed entries are compact by design; implementation history is in git.

- DP1 state refresh — 2026-08-17/18: B10 stale-marker chains, B11/B23 sidecar refresh, and B4/B6 cold task rows. B10 merge 449353d; feed watcher merge 9aa03ac; cold-task wiring merge 87ef9a7.
- B44 — 2026-08-20, 7e1301b: unified sidecar byte-window resolution.
- B45 — 2026-08-20, af77187: shared AskUserQuestion parsing from protocol.
- B46/B24 — 2026-08-21, 85595ae and 4f20ac4: subagent token display and readable lane overflow. B50 tracks the remaining cold-row token gap.
- B48 — 2026-08-20, 719b840: cwd-relative mention search through daemon `files.search`.
- B49 — 2026-08-21, 4934b96: restored faint-text AA contrast.
- B17/B16 — 2026-08-18/19, f70a276 and 772a435: live sidecar promotion/follow and accurate live duration. Live verification remains under B47/B22.
- B40 — 2026-08-23, 735747a: a pencil on a still-queued row pulls its text and attachments back into the composer and drops it from the queue. The queue is webview-only (the daemon never sees a message until release), so no RPC was added; Composer gained a `swapDraft` imperative handle. Race safety rests solely on the edit button unmounting when a row promotes to in-flight. Alex may veto three choices: edit REPLACES the composer draft and requeues the displaced one behind the rest; no edit affordance on the sending row; the pencil glyph itself. Note for future merges: rebasing this onto B39 produced two silently auto-merged `useImperativeHandle` calls, where only the second registers — check for that whenever two branches add handle methods.
- B25 — 2026-08-22, merge c813b7b: status broadcasts reuse `lastPublished` while a runner is attached (detach still forces a disk read); store scans coalesce, stamp the cache at completion, and a `scanGeneration` guard keeps a pre-invalidate scan from stomping the cache. Reviewed twice (converging); stomp/stampede/completion-stamp regressions verified failing-first. Accepted trade-off: an attached session’s cold fields (title, branch, diffStat baseline) can lag while only status flaps arrive, until any store-reading path runs. Flag for Alex: `onObserverChange` still does one cache lookup per observed session per change (coalesced, no defect). Whether Alex’s original report was a hosted session was never confirmed; a terminal session is B51.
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
