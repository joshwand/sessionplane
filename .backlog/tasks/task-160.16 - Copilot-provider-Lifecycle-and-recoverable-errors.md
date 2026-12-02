---
id: TASK-160.16
title: 'Copilot provider: Lifecycle and recoverable errors'
status: To Do
assignee: []
created_date: '2026-12-01T21:44:05Z'
labels:
  - copilot
  - provider
dependencies:
  - TASK-160.5
  - TASK-160.15
references:
  - _memory/knowledgeBase/designs/copilot-provider.md
parent_task_id: TASK-160
ordinal: 321152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Subtask 14 of the approved Copilot provider design (_memory/knowledgeBase/designs/copilot-provider.md, section 10). SessionPlane is adding GitHub Copilot as a third agent provider through @github/copilot-sdk, behind the sessionplane.copilot.enabled flag. Files in scope: `runners/copilot.ts`, `idle-release.ts` wiring, `server.ts` detach paths, shutdown. Read the design sections relevant to these files before planning; facts marked [T] or [A] there still need verifying in this task.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 `session.error` keeps the runner attached and the next send clears it
- [ ] #2 a runtime crash detaches and sends `user-not-available` for parked permissions
- [ ] #3 IdleRelease stops after the grace period and the next send resumes
- [ ] #4 shutdown leaves no runtime processes
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
