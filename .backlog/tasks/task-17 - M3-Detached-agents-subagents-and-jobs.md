---
id: TASK-17
title: 'M3 Detached agents, subagents, and jobs'
status: To Do
assignee: []
created_date: '2026-08-24 06:05'
labels:
  - m3
  - detached
  - lifecycle
dependencies: []
type: feature
ordinal: 17000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Design and deliver daemon-owned detached work that survives turns, with a usable status and control surface. The daemon must distinguish delegated turn-scoped work from detached persistent work; Alex must set sequencing and review the RPC design.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Alex approves sequencing and the RPC design
- [ ] #2 Detached work survives the initiating turn as specified
- [ ] #3 The daemon distinguishes delegated turn-scoped work from detached persistent work
- [ ] #4 Users can inspect provenance, state, output, and lifecycle controls
<!-- AC:END -->
