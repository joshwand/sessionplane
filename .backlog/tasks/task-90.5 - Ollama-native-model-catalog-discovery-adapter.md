---
id: TASK-90.5
title: Ollama-native model-catalog discovery adapter
status: To Do
assignee: []
created_date: '2026-09-27 02:57'
labels: []
dependencies: []
parent_task_id: TASK-90
ordinal: 193152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Add an optional discovery adapter for profiles pointed at a native Ollama endpoint rather than its OpenAI-compatible shim, on top of TASK-90's discovery core.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Ollama-native discovery is available as an optional adapter (e.g. GET /api/tags) for profiles pointed at a native Ollama endpoint rather than its OpenAI-compatible shim
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
- [ ] #3 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #4 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
