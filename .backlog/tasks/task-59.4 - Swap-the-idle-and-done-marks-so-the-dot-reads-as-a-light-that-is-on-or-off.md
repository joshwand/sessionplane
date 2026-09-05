---
id: TASK-59.4
title: Swap the idle and done marks so the dot reads as a light that is on or off
status: To Do
assignee: []
created_date: '2026-09-05 05:57'
labels: []
dependencies: []
parent_task_id: TASK-59
ordinal: 74000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The sidebar draws done as a filled circle and idle as a hollow ring, which is backwards as a metaphor. idle means a live process is sitting there waiting for a prompt and done means no live process at all, so the live one should be the lit lamp and the finished one the dark one. Swap them: idle filled, done hollow. The marks are in packages/webview/src/sidebar/sidebar.css around lines 415-434 and the tokens they draw from are in packages/webview/src/tokens.css around lines 270-290, both of which carry comments explaining the current choice that will need rewriting to match. The unknown state keeps its dashed ring and must stay distinguishable from the now-hollow done mark.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 idle draws as a filled mark and done draws as a hollow one
- [ ] #2 The unknown mark stays visually distinct from the done mark now that both are hollow
- [ ] #3 Comments in tokens.css and sidebar.css describe the marks as they now are, with the reasoning for the lit/unlit reading
- [ ] #4 Existing webview tests pass and any that assert the old mark are updated
<!-- AC:END -->
