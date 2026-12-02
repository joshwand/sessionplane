---
id: TASK-160.18
title: 'Copilot provider: Acceptance and docs'
status: To Do
assignee: []
created_date: '2026-12-01T21:44:10Z'
labels:
  - copilot
  - provider
dependencies:
  - TASK-160.3
  - TASK-160.4
  - TASK-160.5
  - TASK-160.6
  - TASK-160.7
  - TASK-160.8
  - TASK-160.9
  - TASK-160.10
  - TASK-160.11
  - TASK-160.12
  - TASK-160.13
  - TASK-160.14
  - TASK-160.15
  - TASK-160.16
  - TASK-160.17
references:
  - _memory/knowledgeBase/designs/copilot-provider.md
parent_task_id: TASK-160
ordinal: 323152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Subtask 16 of the approved Copilot provider design (_memory/knowledgeBase/designs/copilot-provider.md, section 10). SessionPlane is adding GitHub Copilot as a third agent provider through @github/copilot-sdk, behind the sessionplane.copilot.enabled flag. Files in scope: `docs/copilot-acceptance.md`, this design, `_memory/basicTruths/systemArchitecture.md`. Read the design sections relevant to these files before planning; facts marked [T] or [A] there still need verifying in this task.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A manual Extension Host checklist passes against a real account
- [ ] #2 the parity table matches what shipped
- [ ] #3 basic truths describe the Copilot runner, pool, feed and status
- [ ] #4 the flag default is decided
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
