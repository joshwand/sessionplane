---
id: TASK-133
title: Cold transcript load hides the final answer and drops parallel tool results
status: To Do
assignee: []
created_date: '2026-10-29 23:57'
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
