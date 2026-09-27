---
id: TASK-90.4
title: OpenAI-compatible server model-catalog discovery adapter
status: To Do
assignee: []
created_date: '2026-09-27 02:56'
labels: []
dependencies: []
parent_task_id: TASK-90
ordinal: 192152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Add a discovery adapter for OpenAI-compatible model-list endpoints at a user-configured base URL, covering both remote OpenAI-compatible services and local servers such as LM Studio, llama.cpp server, and vLLM, on top of TASK-90's discovery core.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 OpenAI-compatible servers (remote or local, e.g. LM Studio, llama.cpp server, vLLM) expose the same discovery path when they implement a compatible model-list endpoint at a user-configured base URL
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
- [ ] #3 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #4 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
