---
id: TASK-133
title: Cold transcript load hides the final answer and drops parallel tool results
status: Done
assignee:
  - '@claude'
created_date: '2026-10-29 23:57'
updated_date: '2026-11-21 02:32'
labels:
  - bug
  - transcript
dependencies: []
priority: high
ordinal: 245152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
When a session feed is rebuilt from a full transcript read (`SessionFeed` in packages/daemon/src/feed.ts via `activeChain` in packages/transcript/src/tree.ts; session.ts uses the same chain), the rendered conversation can be wrong in two ways when a turn makes parallel tool calls.

1. Wrong leaf. The CLI writes `last-prompt` markers mid-turn. If the last marker names the result of one of several parallel tool calls, that result sits on a side branch (each parallel tool_result hangs off its own tool_use record). `activeLeaf` treats any marker off the path from the last record to the root as a rewind or fork and picks it, so everything after that point in the turn, including the final assistant answer, disappears from the panel.
2. Missing parallel results. `chainToRoot` follows a single parent chain, so tool_result records for parallel calls other than the one the chain continues through are skipped, and those tool calls render as running forever.

Observed 2026-10-30 in session 15ed85b1-033a-4fcb-995d-8a78fba07a50 after a daemon restart: marker at transcript line 655 named e536f1bb (result of the first of two parallel WebFetch calls); the final answer 7cb979e6 was hidden; the Bash result ffb62fa6 (parent: Bash tool_use 4b791369, sibling of WebFetch tool_use 5c2f6ed5) was dropped, so the Bash call showed a spinner.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A full-read cold load of a transcript whose last `last-prompt` marker names a parallel tool result on a side branch renders through to the newest record, including the final assistant message
- [x] #2 A genuine rewind or fork (marker on a branch the newest record does not descend from because the user rewound or forked) still renders the marked branch, as today
- [x] #3 Every tool call in a parallel batch on the active chain shows its own result after a cold load, in an order the reducer accepts (each result after its tool_use)
- [ ] #4 Results and records from abandoned branches (rewinds, forks) are not pulled into the active chain
- [x] #5 Tests in packages/transcript cover: parallel calls with marker on the first result; parallel calls with marker on the last result; a rewind; and a /compact boundary with logicalParentUuid, using synthetic fixtures (no real transcript content committed)
- [x] #6 The tail-window path in feed.ts is checked for the same parallel-result behaviour, and either covered by the fix or the reason it is unaffected is recorded in the task notes
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. activeLeaf: start from the last record in file order; a marker off its path is ignored when it is an assistant record of a response whose run touches the path, a hook beneath one, or a tool_result for one of its calls; otherwise the marker selects a rewind or fork.
2. activeChain: treat each API response as a unit. Gather assistant records sharing message.id at or beneath the first one on the path; emit the run, then every tool_result answering its calls (with hooks leading to and beneath it) in file order, then continue. Take an off-chain result only when no chain result answers that call, and only from children of chain records.
3. Tail-window cold load in feed.ts feeds records in file order; unchanged.
4. Synthetic-fixture tests for in-order, completion-order, 3-way, interrupt, marker, rewind, fork and compact shapes; reducer-level check.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[15ed85b1-033a-4fcb-995d-8a78fba07a50 / subagent] Implemented on branch worktree-agent-af37f0a5b9225a7f7 (e3670a3 failing tests, 2413580 fix in tree.ts, 6db5501 reducer test). Worktree was created from 6fdbe2e, which predates the TASK-133 commit, so the agent could not log to the task; logged here by the orchestrator. Tail-window path (feed.ts readTailWindow + snapWindowToTurnStart) feeds every record in file order, so each parallel result reaches the reducer after its tool_use and there is no leaf selection; unaffected (its existing limitation: abandoned branches inside the window are fed too).

[15ed85b1-033a-4fcb-995d-8a78fba07a50] Orchestrator verification: transcript tests 222/222 in the worktree. Replayed this session transcript cut at the restart point (line 668): fixed code picks leaf ba7b5f2d, 0 pending tool items, last item is the final answer; main build (dist from Aug 20) picks marker e536f1bb, ends at the session-history WebFetch, 4 tool items stuck pending (Agent, Read, Read, Bash), matching the screenshot. Adversarial review (Opus) in progress.

[15ed85b1-033a-4fcb-995d-8a78fba07a50] Adversarial review (Opus) of 2413580: abandoned-branch exclusion, compact boundaries, rewinds and performance sound; orphaned tool_use on the chain across 400 real transcripts fell 940 -> 1. Blocking finding F1 (confirmed by orchestrator in 038af4f6 lines 156-165): results are written in completion order and the conversation continues from the last-written result; when that is not the result of the batch's final tool_use, later same-message assistant records and their results are dropped (117 dropped tool_use across 400 files, 118 before the change; 50 of 642 batches in 300 files continue through a non-last result). Test fixture only covered in-order results (F2). Related: P1 marker on a hook of a non-continuation result treated as a rewind; P2 interrupt parented on a non-last result; P3 (low) marker on an abandoned batch side result. Sent back to the implementer for a batch-as-unit design; not merged.

[15ed85b1-033a-4fcb-995d-8a78fba07a50] Round 2 (8dfbe89, d75cac3, f5e75bd) fixes review finding F1. Re-review (Opus): dropped tool_use 117 -> 0 and orphaned 1 (in-flight) across 400 real transcripts; no duplicates or result-before-use; no rewind/fork/compact regressions; three longest transcripts 95 ms. Repinned fixtures audited: forked.jsonl +1 previously dropped Bash call; chain-tokens sidecar totals now 0 and 1 tokens from the independent substrateTotal oracle. Merged to main as acd12c1 (no-ff). On merged main: pnpm -r build clean; pnpm -r test all pass (protocol 66, session-view 75, transcript 235, webview 1037, daemon 1263 + 5 skipped, extension 506). Replay of session 15ed85b1 cut at its restart point renders through to the final answer with 0 pending tools; on the Aug 20 main build it stopped at the side-branch marker with 4 tools pending.
AC4 left unchecked: re-review P4 found that hook records from an abandoned branch beneath a chain result can be emitted (synthetic only; the reducer does not render attachments; no real-data instance). Other open re-review items: P1 latent quadratic run gathering when a message.id repeats on two branches with new uuids (0 of 400 real files); P2 a marker on an abandoned batch result after a rewind selects the batch but not the rest of its turn; P3 a marker on an annotation under a shared assistant record is now dismissed; 21 off-path results/run members in real files have non-annotation descendants the chain does not show, unexamined (possibly S6-style second continuations); stale comment near chain-tokens.test.ts:106.
Docs: designs/state-refresh.md "Active transcript chain" rewritten for leaf and batch handling with known limits; reference/claude-store-facts.md line 6 notes the marker is not authoritative and how parallel calls are recorded. systemArchitecture.md does not describe chain or leaf selection; no update needed.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-20: confirmed acd12c1 on main. AC4 left unticked on purpose; its remaining cases (and P1-P3 from the re-review) moved to a follow-up task. Owner chose to close.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-30 00:20
---
executor: claude
session: 15ed85b1-033a-4fcb-995d-8a78fba07a50
starting: orchestrating fix via Sonnet worktree agent; verifying and reviewing before merge
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Cold-load active chain now ignores mid-turn last-prompt markers that point at a parallel tool result and gathers every result in a parallel batch, with genuine rewinds, forks and compact boundaries preserved. Merged as acd12c1 after two Opus review rounds: across 400 real transcripts tool_use with no result fell 940 to 1 (in flight) and dropped tool_use 117 to 0. Build and all package tests green; docs in state-refresh.md and claude-store-facts.md. AC4 (abandoned-branch hook records) and known limits P1-P3 are tracked in the follow-up task.
<!-- SECTION:FINAL_SUMMARY:END -->
