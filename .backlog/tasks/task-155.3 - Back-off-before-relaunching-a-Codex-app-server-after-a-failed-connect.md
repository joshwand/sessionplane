---
id: TASK-155.3
title: Back off before relaunching a Codex app-server after a failed connect
status: To Do
assignee: []
created_date: '2026-11-28 06:22'
labels:
  - bug
  - codex
dependencies: []
parent_task_id: TASK-155
ordinal: 288152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
After a failed connect, CodexCatalog.withTransport closes the transport and the next call launches a new app-server, so every RPC relaunches a server. Hold a failure for a backoff period and answer from it, while still allowing an explicit retry, such as starting a Codex session.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Repeated status or list calls within the backoff period launch no new app-server
- [ ] #2 Starting or resuming a Codex session retries immediately regardless of backoff
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
