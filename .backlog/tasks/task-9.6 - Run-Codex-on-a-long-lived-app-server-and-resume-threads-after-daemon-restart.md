---
id: TASK-9.6
title: Run Codex on a long-lived app-server and resume threads after daemon restart
status: To Do
assignee: []
created_date: '2026-10-04 05:48'
labels:
  - lifecycle
  - daemon
  - codex
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
parent_task_id: TASK-9
ordinal: 234152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Agent-lifecycle section 6.9: spike TASK-9.2 showed codex app-server 0.160.0 keeps turns running across client disconnects and replays pending approvals on thread/resume. Move the daemon's Codex connection pool from daemon-owned stdio children to app-server processes that outlive the daemon (owned via the generic supervisor or codex app-server daemon mode, to be chosen with evidence), connected over a socket transport.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Codex app-server processes survive a daemon restart, and the restarted daemon reconnects to them
- [ ] #2 After restart the daemon resumes each thread it owns; a turn in flight keeps streaming to the panel and its result is shown
- [ ] #3 An approval pending at restart is shown once and can be answered
- [ ] #4 Events emitted while disconnected are recovered from the thread/resume or thread/read turns, not lost
- [ ] #5 Provider credential overlays keep isolated app-servers, as today
- [ ] #6 A Codex version mismatch between the running app-server and the daemon's vendored bindings is detected and handled deliberately
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
