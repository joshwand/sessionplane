---
id: TASK-165.6
title: Screenshot manifest drives capture.mjs
status: To Do
assignee: []
created_date: '2026-12-02T04:19:33Z'
labels: []
dependencies:
  - TASK-165.4
references:
  - _memory/knowledgeBase/designs/user-documentation.md
  - _memory/knowledgeBase/designs/user-documentation-tooling.md
parent_task_id: TASK-165
ordinal: 333152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Per-page shots need one manifest (design section 4).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A screenshots manifest lists each step with page, live flag, alt text, width and the UI source files it depends on
- [ ] #2 capture.mjs reads the manifest and a check reports manifest entries no page uses and image references with no manifest entry
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
- [ ] #3 Review systemArchitecture.md and affected basic truths and designs against the delivered work; update them or record why no update is needed.
<!-- DOD:END -->
