---
id: TASK-160.12
title: 'Copilot provider: Live-driver investigation (approval gate)'
status: To Do
assignee: []
created_date: '2026-12-01T21:43:55Z'
labels:
  - copilot
  - provider
dependencies:
  - TASK-160.3
references:
  - _memory/knowledgeBase/designs/copilot-provider.md
parent_task_id: TASK-160
ordinal: 317152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Subtask 10 of the approved Copilot provider design (_memory/knowledgeBase/designs/copilot-provider.md, section 10). SessionPlane is adding GitHub Copilot as a third agent provider through @github/copilot-sdk, behind the sessionplane.copilot.enabled flag. Files in scope: spike under `spikes/copilot-sdk/` only, findings in this design. Read the design sections relevant to these files before planning; facts marked [T] or [A] there still need verifying in this task. This is an approval gate: the catalog subtask does not start until the user approves the outcome.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Documents what the CLI writes while a session is active (lock or pid files, `getSessionMetadata` and RPC fields)
- [ ] #2 states whether a live signal exists
- [ ] #3 proposes refuse or warn
- [ ] #4 the user approves before subtasks 11 to 13 start
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
