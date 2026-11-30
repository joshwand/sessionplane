---
id: TASK-155.1
title: Decouple daemon.status and sessions.list from Codex availability
status: To Do
assignee: []
created_date: '2026-11-28 06:21'
labels:
  - bug
  - performance
  - codex
dependencies: []
parent_task_id: TASK-155
ordinal: 286152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
daemon.status awaits CodexCatalog.getAvailability() (server.ts daemonStatus) and sessions.list waits on the Codex catalog through a pool lease, so a slow or failing Codex app-server delays Claude session listing, creation and subscription. Serve the last known Codex availability and catalog, refresh in the background, and publish changes through existing notifications.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 daemon.status returns without awaiting a Codex connection
- [ ] #2 sessions.list returns Claude sessions without waiting for the Codex catalog; Codex sessions appear when the catalog is ready
- [ ] #3 Test: a Codex transport whose connect never resolves does not delay daemon.status or sessions.list
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
