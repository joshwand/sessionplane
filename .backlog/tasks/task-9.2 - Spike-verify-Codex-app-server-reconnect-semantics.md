---
id: TASK-9.2
title: 'Spike: verify Codex app-server reconnect semantics'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-10-04 05:28'
updated_date: '2026-10-04 05:39'
labels:
  - lifecycle
  - spike
  - codex
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
parent_task_id: TASK-9
ordinal: 228152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Decision 6.9 assumes the Codex app-server may need only to be kept alive outside the daemon, because it supports multi-client thread subscription and thread/resume. One survey summary claimed connection loss cancels pending approvals. Confirm against the installed app-server source and behaviour.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 States, with source citations or a live check, whether a client that disconnects mid-turn can reconnect and keep receiving that turn's events
- [ ] #2 States whether pending approvals survive a client disconnect
- [ ] #3 Recommends whether Codex needs the generic supervisor or only a long-lived app-server outside the daemon, recorded in agent-lifecycle.md section 6.9
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-04 05:39
---
executor: claude
session: 925043ea-f30c-4ceb-90e8-3dc0cf1171c5 (subagent)
starting: verify app-server reconnect
---
<!-- COMMENTS:END -->
