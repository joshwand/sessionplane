---
id: TASK-15.4
title: Persist the webview message queue
status: To Do
assignee: []
created_date: '2026-08-24 06:06'
labels:
  - m2
  - composer
  - persistence
dependencies: []
parent_task_id: TASK-15
type: enhancement
ordinal: 23000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Persist queued composer messages so reloads or client lifecycle events do not silently lose them. Decide whether ownership belongs in localStorage, VS Code globalState, or daemon-owned state.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Queue ownership and storage are explicitly decided
- [ ] #2 Queued text and attachments survive the approved lifecycle boundaries
- [ ] #3 Released or deleted messages are not resurrected
- [ ] #4 Migration and corruption degrade without blocking the composer
<!-- AC:END -->
