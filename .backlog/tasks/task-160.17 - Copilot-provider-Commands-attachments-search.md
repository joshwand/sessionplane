---
id: TASK-160.17
title: 'Copilot provider: Commands, attachments, search'
status: To Do
assignee: []
created_date: '2026-12-01T21:44:08Z'
labels:
  - copilot
  - provider
dependencies:
  - TASK-160.15
references:
  - _memory/knowledgeBase/designs/copilot-provider.md
parent_task_id: TASK-160
ordinal: 322152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Subtask 15 of the approved Copilot provider design (_memory/knowledgeBase/designs/copilot-provider.md, section 10). SessionPlane is adding GitHub Copilot as a third agent provider through @github/copilot-sdk, behind the sessionplane.copilot.enabled flag. Files in scope: `commands.ts`, `server.ts` attachment guards, new `copilot-search.ts`, webview composer gating. Read the design sections relevant to these files before planning; facts marked [T] or [A] there still need verifying in this task.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 `/compact` and `/rename` work on attached idle sessions
- [ ] #2 images arrive as blobs and file attachments behave as verified or stay hidden
- [ ] #3 search hits jump to the matching item
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
