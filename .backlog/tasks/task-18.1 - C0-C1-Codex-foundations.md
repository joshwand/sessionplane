---
id: TASK-18.1
title: C0-C1 Codex foundations
status: To Do
assignee: []
created_date: '2026-08-24 06:07'
labels:
  - codex
  - parity
  - foundation
dependencies: []
parent_task_id: TASK-18
type: feature
ordinal: 31000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Vendor generate-ts bindings with a version guard; replace per-call child spawning with one shared long-lived app-server; and distinguish not-installed, signed-out, and empty catalog states.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Generated bindings are vendored and guarded against incompatible server versions
- [ ] #2 One shared long-lived app-server serves Codex calls
- [ ] #3 Catalog state distinguishes not-installed, signed-out, and empty
- [ ] #4 Not-installed presentation follows Alex's approved decision
<!-- AC:END -->
