---
id: TASK-11
title: B41 Send a message to a subagent before its next turn
status: To Do
assignee: []
created_date: '2026-08-24 06:04'
labels:
  - later
  - subagents
  - messaging
dependencies: []
type: enhancement
ordinal: 11000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Allow a user to explicitly queue a message for a subagent so it is delivered before that subagent's next turn.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A message can be targeted to an eligible subagent
- [ ] #2 The UI makes delivery timing and queued state clear
- [ ] #3 The message is delivered before the subagent begins its next turn
- [ ] #4 Unavailable or completed subagents produce a clear non-destructive failure
<!-- AC:END -->
