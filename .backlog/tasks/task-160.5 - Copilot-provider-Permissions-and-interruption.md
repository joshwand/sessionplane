---
id: TASK-160.5
title: 'Copilot provider: Permissions and interruption'
status: To Do
assignee: []
created_date: '2026-12-01T21:43:37Z'
labels:
  - copilot
  - provider
dependencies:
  - TASK-160.4
references:
  - _memory/knowledgeBase/designs/copilot-provider.md
parent_task_id: TASK-160
ordinal: 310152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Subtask 3 of the approved Copilot provider design (_memory/knowledgeBase/designs/copilot-provider.md, section 10). SessionPlane is adding GitHub Copilot as a third agent provider through @github/copilot-sdk, behind the sessionplane.copilot.enabled flag. Files in scope: `runners/copilot.ts`, new `copilot-permissions.ts`, tests. Read the design sections relevant to these files before planning; facts marked [T] or [A] there still need verifying in this task.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Pairing works in both arrival orders, by `toolCallId` and by FIFO with payload check when it is absent
- [ ] #2 the pairing and 10-minute timeouts resolve as in section 7
- [ ] #3 allow, allow-for-session and deny round-trip and deny feedback reaches the model
- [ ] #4 unknown kinds prompt in every mode but bypass
- [ ] #5 interrupt with a pending card clears it via `permission.completed` and interrupt-and-send waits for idle
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
