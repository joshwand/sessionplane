---
id: TASK-19.2
title: B53 Stream Codex plan and turn-diff updates
status: To Do
assignee: []
created_date: '2026-08-24 06:07'
labels:
  - codex
  - native
  - plans
  - diffs
dependencies:
  - TASK-18
parent_task_id: TASK-19
type: feature
ordinal: 36000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Map item/plan/delta and turn/diff/updated onto the existing plan-card and diff-card UI. turn/diff/updated should eventually replace the Claude-only file-history diff viewer for Codex.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Plan deltas update the existing plan card incrementally
- [ ] #2 Turn diff updates render in the existing diff-card language
- [ ] #3 Codex diff viewing does not depend on Claude-owned file history
- [ ] #4 Removal or replacement updates do not leave stale cards
<!-- AC:END -->
