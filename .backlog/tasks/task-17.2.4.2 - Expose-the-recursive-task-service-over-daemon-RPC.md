---
id: TASK-17.2.4.2
title: Expose the recursive task service over daemon RPC
status: To Do
assignee: []
created_date: '2026-09-08 01:01'
labels: []
dependencies:
  - TASK-17.2.4.1
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
parent_task_id: TASK-17.2.4
type: feature
ordinal: 84000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Wire the read-only recursive task service into daemon startup, tasks.list/get/stop capability gating, provider refresh triggers and revisioned notifications. Guard behind the approved feature flag. Stop remains capability-rejected until nested control is implemented.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Flag-enabled list/get serve actual Claude and Codex task projections; flag-disabled or failed registry startup never advertises support
- [ ] #2 Invalid requests and cursors yield actionable errors, and stop cannot mutate read-only tasks
- [ ] #3 Provider changes refresh interested clients and reconnect recovers stable identities without reviving stale controls; existing session tests remain green
<!-- AC:END -->
