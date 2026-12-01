---
id: TASK-160.13
title: 'Copilot provider: Catalog'
status: To Do
assignee: []
created_date: '2026-12-01T21:43:58Z'
labels:
  - copilot
  - provider
dependencies:
  - TASK-160.6
  - TASK-160.12
references:
  - _memory/knowledgeBase/designs/copilot-provider.md
parent_task_id: TASK-160
ordinal: 318152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Subtask 11 of the approved Copilot provider design (_memory/knowledgeBase/designs/copilot-provider.md, section 10). SessionPlane is adding GitHub Copilot as a third agent provider through @github/copilot-sdk, behind the sessionplane.copilot.enabled flag. Files in scope: new `copilot-catalog.ts`, `sessions.ts`, `read-state.ts`, `server.ts` list wiring. Read the design sections relevant to these files before planning; facts marked [T] or [A] there still need verifying in this task.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 CLI- and SDK-created sessions appear with cwd grouping and titles
- [ ] #2 `isRemote` sessions are excluded
- [ ] #3 signed-out or missing runtime is distinct from an empty catalog
- [ ] #4 unread and live titles work
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
