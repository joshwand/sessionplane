---
id: TASK-3
title: B51 Represent interactive terminal Claude sessions without PID status records
status: To Do
assignee: []
created_date: '2026-08-24 06:04'
labels:
  - triage
  - observer
  - sessions
dependencies: []
type: bug
ordinal: 3000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A real interactive terminal claude session was verified on 2026-08-21 to write no ~/.claude/sessions/<pid>.json, only a transient key; claude -p writes a record with no status. The observer therefore cannot infer running from the PID record. This is an absence-of-signal problem, not B25 latency, and affects B47 and the observer lane.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The product behavior for terminal sessions with no authoritative running signal is explicitly decided
- [ ] #2 The UI does not falsely claim an unobserved terminal session is running
- [ ] #3 Any implemented signal is validated against a real interactive terminal Claude session
<!-- AC:END -->
