---
id: TASK-16.4
title: Decide ownership of provider profiles and credentials for daemon clients
status: To Do
assignee: []
created_date: '2026-11-21 22:36'
labels: []
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/web-remote-mvp.md
parent_task_id: TASK-16
ordinal: 269152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A web or remote client cannot start, resume or list models for a profiled session, because profile definitions, API keys and workspace trust are owned by the VS Code extension and the daemon holds a profile record and key only in memory while a session is live. Decide whether the daemon becomes the owner or the extension mirrors into it, and how workspace-scoped profiles, trust and keys at rest are handled. Options and trade-offs are in the open question section of the web and remote design.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 An ownership model for profiles, keys and trust is chosen and approved by the user, and recorded in the web and remote design as a decision
- [ ] #2 The decision states how workspace-scoped profiles and Settings Sync are handled and where keys are stored at rest
- [ ] #3 Follow-up implementation tasks are created, including moving the composer model-list request into the daemon
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
