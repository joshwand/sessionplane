---
id: TASK-17.2.15.4.1
title: Persist sampling settings without changing recovered job ownership
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-11 01:05'
updated_date: '2026-09-11 01:05'
labels:
  - m3
  - detached
dependencies: []
parent_task_id: TASK-17.2.15.4
ordinal: 172041
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Add a dedicated serialized registry sampling mutation for the manual-delivery RPC integration. Preserve recovered identity/control status, lifecycle, immutable provenance, output overlay and shared revision/audit behavior.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Sampling-only updates survive restart, preserve recovered unknown/control and newer output overlays, and never acknowledge agent output.
- [ ] #2 Tests verify target switching, validated manual/off settings, immutable creation/lifecycle preservation and failed persistence visibility.
<!-- AC:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-11 01:05
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; agent: /root. Starting registry-only sampling persistence in isolated worktree; no server or output cursor writes.
---
<!-- COMMENTS:END -->
