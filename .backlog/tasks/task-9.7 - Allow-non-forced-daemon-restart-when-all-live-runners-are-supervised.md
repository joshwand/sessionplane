---
id: TASK-9.7
title: Allow non-forced daemon restart when all live runners are supervised
status: To Do
assignee: []
created_date: '2026-10-04 05:48'
labels:
  - lifecycle
  - daemon
dependencies:
  - TASK-9.5
  - TASK-9.6
documentation:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
parent_task_id: TASK-9
ordinal: 235152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Decision 6.7A refuses a non-forced daemon restart while runners are live because restart ends them. Once Claude and Codex runners survive restart (section 6.9), that refusal should apply only to work that would actually be lost.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A non-forced restart proceeds without confirmation when every live runner will survive it
- [ ] #2 Work that would still be lost (unsupervised runners, background tasks in a dying process) keeps the 6.7A refusal and listing
- [ ] #3 agent-lifecycle.md section 6.7 is updated to match
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
