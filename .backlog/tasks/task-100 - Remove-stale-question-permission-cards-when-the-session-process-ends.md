---
id: TASK-100
title: Remove stale question/permission cards when the session process ends
status: To Do
assignee: []
created_date: '2026-09-28 17:45'
labels:
  - bug
  - webview
dependencies: []
ordinal: 208152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
An AskUserQuestion card stayed rendered as 'BLOCKING Waiting on you' after session f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05 errored (error_during_execution in ~/.vsagent/daemon.log). The daemon drops pending permissions on error/exit (server.ts ~4150) and broadcasts permission.resolved, but webview App.tsx (~687, 704) only adds on 'permission' and removes on 'permissionResolved', with no reconciliation on (re)subscribe, so a missed broadcast leaves the card forever. Submit was also disabled with no explanation because an off-screen question was unanswered (permissions.tsx ~143/210). Decision (user, d0516402-3756-4f0b-8e49-57b1e704c6f1): remove the card when the session is idle/exited/errored.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Webview pending-permission state is replaced from the daemon's authoritative list on subscribe/reconnect, not only appended
- [ ] #2 Cards for a session whose status is idle, exited, or errored are removed
- [ ] #3 When Submit is disabled, the card indicates which questions still need an answer
- [ ] #4 Tests cover reconnect resync, removal on session end, and the unanswered-question indicator
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
