---
id: TASK-160.10
title: 'Copilot provider: Models and context'
status: To Do
assignee: []
created_date: '2026-12-01T21:43:50Z'
labels:
  - copilot
  - provider
dependencies:
  - TASK-160.5
references:
  - _memory/knowledgeBase/designs/copilot-provider.md
parent_task_id: TASK-160
ordinal: 315152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Subtask 8 of the approved Copilot provider design (_memory/knowledgeBase/designs/copilot-provider.md, section 10). SessionPlane is adding GitHub Copilot as a third agent provider through @github/copilot-sdk, behind the sessionplane.copilot.enabled flag. Files in scope: `model-list-fetch.ts`, `model-list-store.ts`, `model-shortlist-store.ts`, `runners/copilot.ts`. Read the design sections relevant to these files before planning; facts marked [T] or [A] there still need verifying in this task.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 `models.list` returns `listModels()` with context length and no USD pricing
- [ ] #2 the background fetch uses a short-lived lease
- [ ] #3 the picker switches model mid-session
- [ ] #4 context usage updates each turn
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
