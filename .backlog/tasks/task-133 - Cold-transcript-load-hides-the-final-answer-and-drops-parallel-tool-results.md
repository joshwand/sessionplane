---
id: TASK-133
title: Cold transcript load hides the final answer and drops parallel tool results
status: In Progress
assignee:
  - '@claude'
created_date: '2026-10-29 23:57'
updated_date: '2026-10-30 00:26'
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
- [ ] #1 A full-read cold load of a transcript whose last `last-prompt` marker names a parallel tool result on a side branch renders through to the newest record, including the final assistant message
- [ ] #2 A genuine rewind or fork (marker on a branch the newest record does not descend from because the user rewound or forked) still renders the marked branch, as today
- [ ] #3 Every tool call in a parallel batch on the active chain shows its own result after a cold load, in an order the reducer accepts (each result after its tool_use)
- [ ] #4 Results and records from abandoned branches (rewinds, forks) are not pulled into the active chain
- [ ] #5 Tests in packages/transcript cover: parallel calls with marker on the first result; parallel calls with marker on the last result; a rewind; and a /compact boundary with logicalParentUuid, using synthetic fixtures (no real transcript content committed)
- [ ] #6 The tail-window path in feed.ts is checked for the same parallel-result behaviour, and either covered by the fix or the reason it is unaffected is recorded in the task notes
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Classify a parallel-result side branch structurally: a user record carrying tool_result blocks whose parent assistant record holds those tool_use ids and has another child assistant record with the same message.id.
2. activeLeaf: start from the newest record not on a side branch; ignore a marker that is a side-branch record hanging off the main path; otherwise the marker still selects a rewind or fork.
3. activeChain: after the parent walk, add each side branch (result plus attachment descendants) hanging off a chain assistant record, after the last assistant record of that response.
4. Tail-window cold load in feed.ts feeds records in file order, so needs no change.
5. Synthetic fixture tests in packages/transcript/test/tree.test.ts plus a reducer-level test.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[15ed85b1-033a-4fcb-995d-8a78fba07a50 / subagent] Implemented on branch worktree-agent-af37f0a5b9225a7f7 (f697357 failing tests, 89956b3 fix in tree.ts, 29b66ba reducer test). Worktree was created from f8450ea, which predates the TASK-133 commit, so the agent could not log to the task; logged here by the orchestrator. Tail-window path (feed.ts readTailWindow + snapWindowToTurnStart) feeds every record in file order, so each parallel result reaches the reducer after its tool_use and there is no leaf selection; unaffected (its existing limitation: abandoned branches inside the window are fed too).

[15ed85b1-033a-4fcb-995d-8a78fba07a50] Orchestrator verification: transcript tests 222/222 in the worktree. Replayed this session transcript cut at the restart point (line 668): fixed code picks leaf ba7b5f2d, 0 pending tool items, last item is the final answer; main build (dist from Aug 20) picks marker e536f1bb, ends at the session-history WebFetch, 4 tool items stuck pending (Agent, Read, Read, Bash), matching the screenshot. Adversarial review (Opus) in progress.

[15ed85b1-033a-4fcb-995d-8a78fba07a50] Adversarial review (Opus) of 89956b3: abandoned-branch exclusion, compact boundaries, rewinds and performance sound; orphaned tool_use on the chain across 400 real transcripts fell 940 -> 1. Blocking finding F1 (confirmed by orchestrator in 038af4f6 lines 156-165): results are written in completion order and the conversation continues from the last-written result; when that is not the result of the batch's final tool_use, later same-message assistant records and their results are dropped (117 dropped tool_use across 400 files, 118 before the change; 50 of 642 batches in 300 files continue through a non-last result). Test fixture only covered in-order results (F2). Related: P1 marker on a hook of a non-continuation result treated as a rewind; P2 interrupt parented on a non-last result; P3 (low) marker on an abandoned batch side result. Sent back to the implementer for a batch-as-unit design; not merged.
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
