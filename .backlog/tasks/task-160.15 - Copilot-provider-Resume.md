---
id: TASK-160.15
title: 'Copilot provider: Resume'
status: To Do
assignee: []
created_date: '2026-12-01T21:44:03Z'
labels:
  - copilot
  - provider
dependencies:
  - TASK-160.13
  - TASK-160.14
references:
  - _memory/knowledgeBase/designs/copilot-provider.md
parent_task_id: TASK-160
ordinal: 320152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Subtask 13 of the approved Copilot provider design (_memory/knowledgeBase/designs/copilot-provider.md, section 10). SessionPlane is adding GitHub Copilot as a third agent provider through @github/copilot-sdk, behind the sessionplane.copilot.enabled flag. Files in scope: `runners/copilot.ts`, `server.ts` resume. Read the design sections relevant to these files before planning; facts marked [T] or [A] there still need verifying in this task.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 `sessions.resume` reattaches with the same model and continues
- [ ] #2 resume applies the gate's outcome (refuse, or warn when `clientName` is not SessionPlane's)
- [ ] #3 the `session.resume` event does not break the feed
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
