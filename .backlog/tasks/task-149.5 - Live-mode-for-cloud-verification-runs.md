---
id: TASK-149.5
title: Live mode for cloud verification runs
status: To Do
assignee: []
created_date: '2026-11-26 07:28'
labels: []
dependencies:
  - TASK-149.4
references:
  - _memory/knowledgeBase/designs/cloud-verification.md
parent_task_id: TASK-149
ordinal: 278152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
--live flag runs the real claude CLI inside the sandbox so the extension can start and stream tiny haiku sessions.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 --live run starts a new session from the extension and the MP4 shows streamed output
- [ ] #2 Default runs still pass no provider credentials to the extension
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
