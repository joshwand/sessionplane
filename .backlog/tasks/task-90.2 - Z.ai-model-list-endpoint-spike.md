---
id: TASK-90.2
title: Z.ai model-list endpoint spike
status: To Do
assignee: []
created_date: '2026-09-27 02:56'
labels: []
dependencies: []
parent_task_id: TASK-90
type: spike
ordinal: 190152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Determine whether Z.ai exposes any live model-list endpoint before building a Z.ai discovery adapter. Nobody has confirmed this; GET /api/paas/v4/models is an unverified guess carried over from TASK-90's original scope. Sequence this early, in parallel with the other provider-adapter increments, so it does not block them.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The spike confirms whether Z.ai exposes a working model-list endpoint (e.g. GET /api/paas/v4/models) and records the request/response actually observed, or records that no such endpoint could be found
- [ ] #2 If Z.ai does not support a model-list endpoint, the outcome 'Z.ai keeps its shipped catalog and manual entry, no adapter built' is recorded as valid and no further Z.ai adapter task is created
- [ ] #3 If Z.ai does support a model-list endpoint, the spike records its authentication requirements and response shape so a follow-up adapter task can be scoped
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
- [ ] #3 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #4 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
