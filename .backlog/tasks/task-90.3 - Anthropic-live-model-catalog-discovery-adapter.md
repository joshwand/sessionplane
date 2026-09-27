---
id: TASK-90.3
title: Anthropic live model-catalog discovery adapter
status: To Do
assignee: []
created_date: '2026-09-27 02:56'
labels: []
dependencies: []
parent_task_id: TASK-90
ordinal: 191152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Add the Anthropic provider adapter on top of TASK-90's discovery core. Anthropic's GET /v1/models endpoint is confirmed to exist (a prior probe reached it and got an authentication error), but its authenticated response shape has never been observed, so this increment must confirm the actual shape before relying on it for parsing or canonical-name mapping.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The Anthropic profile fetches its current model catalog from GET /v1/models using x-api-key or an OAuth bearer token plus the anthropic-beta header, when a usable credential is present
- [ ] #2 The increment records the actually-observed authenticated response shape from GET /v1/models (fields, pagination if any) rather than assuming it, before the parser is finalized
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
- [ ] #3 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #4 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
