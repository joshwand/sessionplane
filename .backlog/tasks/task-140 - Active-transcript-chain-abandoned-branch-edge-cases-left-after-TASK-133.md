---
id: TASK-140
title: 'Active transcript chain: abandoned-branch edge cases left after TASK-133'
status: To Do
assignee: []
created_date: '2026-11-21 02:32'
labels:
  - bug
dependencies: []
priority: low
type: bug
ordinal: 261152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Follow-up to TASK-133 (merged as acd12c1). Edge cases in packages/transcript/src/tree.ts (activeLeaf/activeChain) found by the Opus re-review, none seen in real data across 400 transcripts: (AC4 of TASK-133) hook records from an abandoned branch beneath a chain result can be emitted, synthetic fixtures only and the reducer does not render attachments; (P1) latent quadratic run gathering when a message.id repeats on two branches with new uuids, 0 of 400 real files; (P2) a marker on an abandoned batch result after a rewind selects the batch but not the rest of its turn; (P3) a marker on an annotation under a shared assistant record is now dismissed; also 21 off-path results/run members in real files have non-annotation descendants worth a look. Known limits are listed in _memory/knowledgeBase/designs/state-refresh.md 'Active transcript chain'. Fix only if a real-data instance appears or the cases are cheap; otherwise keep the design doc limits current.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Results and records from abandoned branches (rewinds, forks) are not pulled into the active chain, including hook records beneath a chain result
- [ ] #2 Run gathering stays linear when a message.id repeats across branches
- [ ] #3 A marker on an abandoned batch result after a rewind selects the whole turn, and a marker on an annotation under a shared assistant record is handled deliberately
- [ ] #4 Tests use synthetic fixtures for each case and fail against the pre-fix code; state-refresh.md limits updated to match
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
