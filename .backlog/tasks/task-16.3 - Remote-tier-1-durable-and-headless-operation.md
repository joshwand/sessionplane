---
id: TASK-16.3
title: Remote tier 1 durable and headless operation
status: To Do
assignee: []
created_date: '2026-08-24 06:06'
labels:
  - m3
  - remote
  - tailscale
dependencies: []
parent_task_id: TASK-16
type: feature
ordinal: 27000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Add configurable binding, Tailscale transport, durable token handling, daemon roster, and headless lifecycle fixes after the tier 0 and web MVP foundations.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Binding is configurable without weakening safe defaults
- [ ] #2 Tailscale transport and durable token handling follow the approved security model
- [ ] #3 Clients can discover the appropriate daemon through a roster
- [ ] #4 Headless daemon lifecycle is reliable without VS Code
<!-- AC:END -->
