---
id: TASK-6
title: 'B60 Summarize Bash commands in composer, sidebar, and transcript views'
type: enhancement
status: To Do
assignee: []
created_date: '2026-08-24 06:04'
updated_date: '2026-11-21 22:41'
labels:
  - triage
  - session
  - tools
  - ai
dependencies: []
ordinal: 6000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Use a small model to produce a compact explanation of what a Bash command is doing for the space available in the session UI. Scope cost, latency, privacy, fallback, and trust behavior before implementation.

related/follow-up - actually even more important and maybe implement first: this needs to go in composer eyebrow and sidebar expansions/subtask lists
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The UX and model-call policy are decided before implementation
- [ ] #2 Summaries fit the available UI space and remain distinguishable from the literal command
- [ ] #3 Failure or unavailability falls back without blocking command execution
- [ ] #4 The feature does not send command content externally without an approved policy
<!-- AC:END -->
