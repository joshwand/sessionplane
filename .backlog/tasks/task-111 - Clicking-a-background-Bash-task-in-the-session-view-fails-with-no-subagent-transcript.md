---
id: TASK-111
title: >-
  Clicking a background Bash task in the session view fails with 'no subagent
  transcript'
status: To Do
assignee: []
created_date: '2026-09-29 06:54'
labels: []
dependencies: []
type: bug
ordinal: 218152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
In the vsagent session view, opening a background task whose id is a Claude Code background Bash task (for example bshvoaij9) shows 'subagent transcript failed for <session>/<id>: Error: session <session> has no subagent transcript for <id>'. The UI appears to treat background shell tasks as subagents and calls sessions.subagentTranscript for them. Observed 2026-09-28 on a session that ran background Bash commands.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Background Bash tasks are distinguished from subagents and never request sessions.subagentTranscript
- [ ] #2 Opening a background Bash task shows its command and available output or status instead of an error
- [ ] #3 Tests cover a session containing both a background Bash task and a subagent
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
