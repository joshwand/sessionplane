---
id: TASK-99
title: Daemon rechecks cold subagents marked running and pushes closed
status: To Do
assignee: []
created_date: '2026-09-28 17:45'
labels:
  - bug
  - daemon
dependencies: []
ordinal: 207152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
For sessions with no live runner, packages/daemon/src/cold-tasks.ts marks a subagent 'running' if its sidecar mtime is within SIDECAR_RUNNING_WINDOW_MS (45s), but only re-derives when something re-lists the session, so finished agents stay 'running' indefinitely in clients (session f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05: two agents silent 3.6 and 11.6 min still shown running). runningSessionIds() at ~cold-tasks.ts:151 may be intended for a sweep; check whether it is wired. Decision (user, d0516402-3756-4f0b-8e49-57b1e704c6f1): daemon rechecks on a timer.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 While any cold session has a subagent reported running, the daemon periodically rechecks it without client polling
- [ ] #2 When a sidecar goes quiet past the window, clients receive a pushed update with state closed
- [ ] #3 The timer stops when no cold task is running
- [ ] #4 Daemon tests cover the running-to-closed push with fake timers
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
