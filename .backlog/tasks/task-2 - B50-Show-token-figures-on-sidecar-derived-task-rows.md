---
id: TASK-2
title: B50 Show token figures on sidecar-derived task rows
status: To Do
assignee: []
created_date: '2026-08-24 06:04'
labels:
  - triage
  - sidebar
  - subagents
  - tokens
dependencies: []
type: bug
ordinal: 2000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Cold sidecar-derived task rows omit token figures because TaskSummary.tokens is only produced by a live runner. ChainSummary.tokens recovered exact values for 342 of 419 real sidecars. Decide whether the benefit justifies adding a JSONL read per subagent to ColdTaskCache's current one-stat-per-session budget.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A cost decision is recorded before implementation
- [ ] #2 If approved, cold task rows show exact token figures whenever recoverable from sidecars
- [ ] #3 Missing or unreadable token data degrades gracefully without breaking sidebar refresh
- [ ] #4 Performance impact is measured against the current cache budget
<!-- AC:END -->
