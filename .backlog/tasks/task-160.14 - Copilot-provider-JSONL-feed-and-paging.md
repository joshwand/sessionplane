---
id: TASK-160.14
title: 'Copilot provider: JSONL feed and paging'
status: To Do
assignee: []
created_date: '2026-12-01T21:44:01Z'
labels:
  - copilot
  - provider
dependencies:
  - TASK-160.6
  - TASK-160.13
references:
  - _memory/knowledgeBase/designs/copilot-provider.md
parent_task_id: TASK-160
ordinal: 319152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Subtask 12 of the approved Copilot provider design (_memory/knowledgeBase/designs/copilot-provider.md, section 10). SessionPlane is adding GitHub Copilot as a third agent provider through @github/copilot-sdk, behind the sessionplane.copilot.enabled flag. Files in scope: `copilot-feed.ts` jsonl reader and paging. Read the design sections relevant to these files before planning; facts marked [T] or [A] there still need verifying in this task.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Opening an unattached session leaves its directory byte-identical
- [ ] #2 history pages with an event-index cursor
- [ ] #3 status of an unattached session derives from persisted events as in section 4
- [ ] #4 unknown event types are tolerated
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
