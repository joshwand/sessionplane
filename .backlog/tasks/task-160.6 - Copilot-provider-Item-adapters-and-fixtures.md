---
id: TASK-160.6
title: 'Copilot provider: Item adapters and fixtures'
status: To Do
assignee: []
created_date: '2026-12-01T21:43:39Z'
labels:
  - copilot
  - provider
dependencies:
  - TASK-160.4
references:
  - _memory/knowledgeBase/designs/copilot-provider.md
parent_task_id: TASK-160
ordinal: 311152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Subtask 4 of the approved Copilot provider design (_memory/knowledgeBase/designs/copilot-provider.md, section 10). SessionPlane is adding GitHub Copilot as a third agent provider through @github/copilot-sdk, behind the sessionplane.copilot.enabled flag. Files in scope: `copilot-items.ts`, scrubbed spike fixtures, tests. Read the design sections relevant to these files before planning; facts marked [T] or [A] there still need verifying in this task.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Tool calls, results, Bash and failures map to shared components
- [ ] #2 write tools render through `EditCards` where a diff exists
- [ ] #3 permission replay survives reopening
- [ ] #4 unknown event types are ignored without throwing
- [ ] #5 the raw event type is kept in item metadata
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
