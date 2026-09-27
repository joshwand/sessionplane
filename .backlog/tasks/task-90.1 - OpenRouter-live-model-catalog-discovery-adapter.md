---
id: TASK-90.1
title: OpenRouter live model-catalog discovery adapter
status: To Do
assignee: []
created_date: '2026-09-27 02:56'
labels: []
dependencies: []
parent_task_id: TASK-90
ordinal: 189152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Add the OpenRouter provider adapter on top of TASK-90's discovery core. OpenRouter's GET https://openrouter.ai/api/v1/models is the only endpoint in this initiative confirmed live and working today (unauthenticated, returns provider-specific ids including anthropic/claude-opus-5.5), so this adapter ships first after the core lands and exercises the core's fetch abstraction, TTL cache, and fallback/merge behavior end to end.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The OpenRouter profile fetches its current model catalog from GET https://openrouter.ai/api/v1/models without requiring a credential, using the discovery core's fetch abstraction
- [ ] #2 :batch-suffixed and ~-prefixed alias entries returned by OpenRouter are excluded from the discovered catalog
- [ ] #3 Unit tests cover a successful OpenRouter fetch merging over the shipped catalog and cover alias/:batch filtering
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
- [ ] #3 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #4 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
