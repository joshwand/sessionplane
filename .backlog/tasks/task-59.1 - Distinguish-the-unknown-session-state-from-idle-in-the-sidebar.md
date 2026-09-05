---
id: TASK-59.1
title: Distinguish the unknown session state from idle in the sidebar
status: To Do
assignee: []
created_date: '2026-09-05 04:40'
labels: []
dependencies: []
parent_task_id: TASK-59
ordinal: 70000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
sessionRowState maps both idle and a status the daemon could not read to a mark that renders identically (a hollow grey ring, sidebar.css lines 429-434), and ROW_STATE_WORDS gives unknown the empty string (model.ts around line 171) so neither the meta line nor the tooltip says anything about it. A cold session therefore shows a ring with no word anywhere. Give unknown its own mark and its own word.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The unknown row state renders with a mark visibly distinct from idle
- [ ] #2 The unknown row state contributes a status word to the meta line, accessible name, and tooltip
- [ ] #3 Marks stay distinguishable by shape, not colour alone, on Dark Modern and Light Modern
- [ ] #4 Unit tests in packages/webview cover the unknown state word and mark
<!-- AC:END -->
