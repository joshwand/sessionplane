---
id: TASK-169
title: Carry Copilot credit usage across a session ID change
status: To Do
assignee: []
created_date: '2026-12-08T15:17:20Z'
labels:
  - copilot
  - daemon
dependencies: []
references:
  - _memory/knowledgeBase/designs/copilot-claude-transport.md
type: bug
ordinal: 350152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Per-session GitHub Copilot usage (CopilotUsageStore, copilot-usage.json, Session.copilotUsage) is keyed by the session ID current when the proxy credential was issued. When a running session's ID changes (the daemon's activeSessionId moves, for example on a resume that forks a new Claude session ID), usage recorded under the old ID is not moved, so the session's credits and the USD spend derived from them under-count. Found during TASK-159.5; see copilot-claude-transport.md section Implementation (TASK-159.5).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Find every path where a live Claude session's ID changes and record them in the task notes
- [ ] #2 Copilot usage recorded under the old ID is merged into the new ID, persisted, and the old entry removed
- [ ] #3 Session.copilotUsage and costUsd after the change equal the totals before plus any later usage
- [ ] #4 A daemon test covers an ID change mid-run
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
