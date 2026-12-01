---
id: TASK-159.5
title: Copilot model catalog and credit usage for Claude profiles
status: To Do
assignee: []
created_date: '2026-12-01T20:35:29Z'
labels:
  - copilot
  - models
dependencies:
  - TASK-159.3
references:
  - _memory/knowledgeBase/reference/github-copilot.md
parent_task_id: TASK-159
ordinal: 299152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Copilot enables a per-account subset of Claude models (some disabled by policy or plan) and reports credit usage in copilot_usage, which the Claude SDK discards. Users should see the models they can actually use and what a session cost.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The model picker for a Copilot profile lists the models CAPI reports as enabled for Messages
- [ ] #2 Disabled models are hidden or marked with the reason CAPI gives
- [ ] #3 Per-session Copilot credit usage captured by the proxy is shown in the UI, in units the design confirms
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
