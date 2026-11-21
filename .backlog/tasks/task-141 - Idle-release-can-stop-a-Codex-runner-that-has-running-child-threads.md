---
id: TASK-141
title: Idle release can stop a Codex runner that has running child threads
status: To Do
assignee: []
created_date: '2026-11-21 09:39'
labels:
  - bug
dependencies: []
priority: medium
type: bug
ordinal: 262152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Follow-up to TASK-9.9 (idle runner release, merged via 60e26cb). isIdleReleasable in packages/daemon/src/server.ts decides from the runner's own status, and a Codex runner's status does not reflect its child threads (subagents), so a Codex session with running children can be released after the grace period and the children killed. Related: TASK-92 (resumed Codex session broadcast as idle while its thread is mid-turn) and TASK-59.3 (map Codex thread status onto session status); fixing either may cover this, so check them first.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A Codex runner with a running child thread is not released by the idle timer
- [ ] #2 Release proceeds normally once every child thread has settled
- [ ] #3 Tests cover a Codex runner with running and with settled children and fail against the pre-fix code
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
