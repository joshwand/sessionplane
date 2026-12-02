---
id: TASK-165.5
title: 'Docs CI: pull-request workflow and release-workflow publish checks'
status: To Do
assignee: []
created_date: '2026-12-02T04:19:30Z'
labels: []
dependencies:
  - TASK-165.1
  - TASK-165.4
references:
  - _memory/knowledgeBase/designs/user-documentation.md
  - _memory/knowledgeBase/designs/user-documentation-tooling.md
parent_task_id: TASK-165
ordinal: 332152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Tooling design decision 4 and 6: PR checks only when site/ or generator inputs change; release workflow repeats the drift check.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A pull-request workflow runs only on changes to site/ or generator inputs and runs the docs build, internal link check, generate --check, typecheck and tests, uploading the built site as an artifact
- [ ] #2 release.yml runs generate --check
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
- [ ] #3 Review systemArchitecture.md and affected basic truths and designs against the delivered work; update them or record why no update is needed.
<!-- DOD:END -->
