---
id: TASK-129
title: Daemon-published pending user messages for non-webview clients
status: To Do
assignee: []
created_date: '2026-10-24 00:43'
labels:
  - composer
  - web-remote
  - unscheduled
dependencies:
  - TASK-13
ordinal: 242152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
TASK-13 shows a sent composer message as a pending transcript row inside the VS Code webview, matched to the authoritative row by clientMessageId. Other clients (the web remote, see _memory/knowledgeBase/designs/web-remote-mvp.md) do not see that pending row. Have the daemon publish pending user messages from sessions.send/interruptAndSend so every subscribed client can show them, using the same clientMessageId, and retire them when the authoritative item arrives or the send fails. Pending items must stay out of snapshots and paging cursors.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A message sent from one client appears as pending in other subscribed clients before the authoritative transcript item arrives
- [ ] #2 The pending item is replaced by the authoritative item with the same clientMessageId without duplicate rows
- [ ] #3 Failed sends retire the pending item in all clients
- [ ] #4 Pending items never appear in session snapshots or paging results
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
