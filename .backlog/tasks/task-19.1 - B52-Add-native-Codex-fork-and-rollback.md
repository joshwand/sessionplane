---
id: TASK-19.1
title: B52 Add native Codex fork and rollback
status: To Do
assignee: []
created_date: '2026-08-24 06:07'
labels:
  - codex
  - native
  - fork
dependencies:
  - TASK-18
parent_task_id: TASK-19
type: feature
ordinal: 35000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Expose thread/fork and thread/rollback as native Codex fork and rewind behavior. Fork is currently hidden; decide whether it should instead be promoted into the parity epic.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Alex decides whether native fork belongs in parity or deferred native scope
- [ ] #2 Users can fork or roll back only when the server supports it
- [ ] #3 The UI clearly distinguishes fork from rollback and prevents accidental data loss
<!-- AC:END -->
