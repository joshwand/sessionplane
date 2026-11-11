---
id: TASK-78.2
title: Choose and apply an open-source or source-available license
status: To Do
assignee: []
created_date: '2026-11-11 18:20'
labels: []
dependencies: []
parent_task_id: TASK-78
ordinal: 254152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
packages/extension/LICENSE is proprietary "all rights reserved", which forbids use by anyone who finds the public repo. The user chooses the license; this task applies it. Blocks making the repository public.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The user has chosen a license
- [ ] #2 A root LICENSE and packages/extension/LICENSE carry the chosen license text
- [ ] #3 The license field in every package.json matches the chosen SPDX identifier
- [ ] #4 The packaged VSIX contains the new LICENSE
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
