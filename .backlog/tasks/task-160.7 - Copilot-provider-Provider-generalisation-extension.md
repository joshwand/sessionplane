---
id: TASK-160.7
title: 'Copilot provider: Provider generalisation: extension'
status: To Do
assignee: []
created_date: '2026-12-01T21:43:42Z'
labels:
  - copilot
  - provider
dependencies:
  - TASK-160.4
references:
  - _memory/knowledgeBase/designs/copilot-provider.md
parent_task_id: TASK-160
ordinal: 312152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Subtask 5 of the approved Copilot provider design (_memory/knowledgeBase/designs/copilot-provider.md, section 10). SessionPlane is adding GitHub Copilot as a third agent provider through @github/copilot-sdk, behind the sessionplane.copilot.enabled flag. Files in scope: `extension/src/chat-panel.ts`, `settings-service.ts`, extension commands and package settings. Read the design sections relevant to these files before planning; facts marked [T] or [A] there still need verifying in this task.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 No `!== 'codex'` site in the extension assumes Claude for Copilot
- [ ] #2 New Session offers Copilot only with the capability and a trusted workspace
- [ ] #3 untrusted workspaces start no Copilot session
- [ ] #4 `sessionplane.copilot.*` settings read and write through `settings-service.ts`
- [ ] #5 existing Claude and Codex tests still pass
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
