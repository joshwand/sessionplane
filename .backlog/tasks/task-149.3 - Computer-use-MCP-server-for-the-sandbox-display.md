---
id: TASK-149.3
title: Computer-use MCP server for the sandbox display
status: To Do
assignee: []
created_date: '2026-11-26 07:28'
labels: []
dependencies:
  - TASK-149.1
references:
  - _memory/knowledgeBase/designs/cloud-verification.md
parent_task_id: TASK-149
ordinal: 276152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Small MCP server run inside the sandbox giving Claude Code screenshot, click, double-click, type, key, scroll and wait on the X display; each screenshot saved with a step label.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Tools work against Xvfb via xdotool and a screenshot utility, with unit tests for argument handling
- [ ] #2 Each screenshot is written to the artifact directory with a monotonically numbered step label
- [ ] #3 Screenshots are scaled to fit model image limits and click coordinates map back correctly
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
