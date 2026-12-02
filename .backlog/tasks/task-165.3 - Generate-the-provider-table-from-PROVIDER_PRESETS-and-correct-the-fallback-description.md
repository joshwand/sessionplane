---
id: TASK-165.3
title: >-
  Generate the provider table from PROVIDER_PRESETS and correct the fallback
  description
status: To Do
assignee: []
created_date: '2026-12-02T04:19:25Z'
labels: []
dependencies:
  - TASK-165.1
references:
  - _memory/knowledgeBase/designs/user-documentation.md
  - _memory/knowledgeBase/designs/user-documentation-tooling.md
parent_task_id: TASK-165
ordinal: 330152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
docs/providers.md lists providers by hand and describes quota fallback as working, which the daemon does not do yet (TASK-31; decision 6).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The shipped provider table is generated from PROVIDER_PRESETS with a --check mode
- [ ] #2 docs/providers.md no longer claims fallback on quota errors works
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
- [ ] #3 Review systemArchitecture.md and affected basic truths and designs against the delivered work; update them or record why no update is needed.
<!-- DOD:END -->
