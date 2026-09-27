---
id: TASK-96.1
title: Separate turn state from background activity in session status
status: To Do
assignee: []
created_date: '2026-09-27 22:37'
labels:
  - lifecycle
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
parent_task_id: TASK-96
ordinal: 198152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Design decision 6.2: a session's foreground turn state is tracked separately from its running background tasks. Send, queue and interrupt and send key off turn state; the sidebar and header show both. Today the Claude runner status getter reports running whenever the task tracker has running tasks, which blocks interrupt and send (TASK-93).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Protocol exposes turn state and background activity separately for Claude and Codex sessions
- [ ] #2 Composer controls use turn state; a session idle with background tasks accepts a send immediately
- [ ] #3 Sidebar and header show background activity distinctly from a running turn
- [ ] #4 Tests cover idle-with-background-tasks for send, queue and interrupt and send
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
