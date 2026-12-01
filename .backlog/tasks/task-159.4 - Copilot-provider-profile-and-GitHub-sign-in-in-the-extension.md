---
id: TASK-159.4
title: Copilot provider profile and GitHub sign-in in the extension
status: To Do
assignee: []
created_date: '2026-12-01T20:35:27Z'
labels:
  - copilot
  - extension
dependencies:
  - TASK-159.1
  - TASK-159.3
references:
  - _memory/knowledgeBase/reference/github-copilot.md
parent_task_id: TASK-159
ordinal: 298152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Users need a way to choose Copilot as the inference source for a Claude session and to sign in to GitHub, using the existing provider-profile system rather than a parallel mechanism.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A Copilot preset is available for Claude profiles and is labelled as using an undocumented endpoint
- [ ] #2 The extension obtains the GitHub token by the design's chosen source, passes it to the daemon in memory only, and refreshes it on session change
- [ ] #3 A signed-out or non-Copilot account produces a clear repair message rather than a failed turn
- [ ] #4 A live Claude session on a Copilot profile completes a turn with tool use
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
