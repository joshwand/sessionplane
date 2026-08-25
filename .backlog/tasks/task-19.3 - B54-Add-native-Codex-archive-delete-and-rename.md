---
id: TASK-19.3
title: B54 Add native Codex archive delete and rename
status: To Do
assignee: []
created_date: '2026-08-24 06:07'
labels:
  - codex
  - native
  - sessions
dependencies:
  - TASK-18
parent_task_id: TASK-19
type: feature
ordinal: 37000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Expose thread/archive, thread/delete, and thread/name/set for Codex. Archive overlaps completed B37 and may reach Codex before equivalent Claude delete and rename behavior.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Supported Codex sessions can be archived and renamed
- [ ] #2 Delete requires clear destructive confirmation and exact targeting
- [ ] #3 Unsupported operations are hidden or disabled with a reason
- [ ] #4 Shared archive UI remains coherent across providers
<!-- AC:END -->
