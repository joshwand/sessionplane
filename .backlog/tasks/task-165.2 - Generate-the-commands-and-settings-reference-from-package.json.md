---
id: TASK-165.2
title: Generate the commands and settings reference from package.json
status: To Do
assignee: []
created_date: '2026-12-02T04:19:22Z'
labels: []
dependencies:
  - TASK-165.1
references:
  - _memory/knowledgeBase/designs/user-documentation.md
  - _memory/knowledgeBase/designs/user-documentation-tooling.md
parent_task_id: TASK-165
ordinal: 329152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Commands and settings pages must not drift from packages/extension/package.json contributes.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The generator writes commands and settings reference pages from package.json contributes plus a notes file
- [ ] #2 --check fails when package.json changes without regenerating
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
- [ ] #3 Review systemArchitecture.md and affected basic truths and designs against the delivered work; update them or record why no update is needed.
<!-- DOD:END -->
