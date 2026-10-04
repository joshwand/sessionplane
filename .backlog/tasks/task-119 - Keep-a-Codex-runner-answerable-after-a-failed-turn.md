---
id: TASK-119
title: Keep a Codex runner answerable after a failed turn
status: To Do
assignee: []
created_date: '2026-10-04 05:42'
labels:
  - bug
  - daemon
dependencies:
  - TASK-117
ordinal: 230152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Same mechanism as TASK-117, Codex side. CodexRunner (packages/daemon/src/runners/codex.ts, turn/completed failed ~584 and error notification with willRetry:false ~617) reports status 'error' while its app-server transport stays alive. server.ts onStatus detaches any non-recoverable error, so a later permission request from that still-running Codex thread would be broadcast but permissions.respond would fail with "no pending permission". TASK-117 added the `recoverable` flag to RunnerEvents.onStatus for the Claude runner only.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A failed Codex turn whose transport stays alive reports a recoverable error and the runner stays attached
- [ ] #2 A permission request after such a failure can be answered
- [ ] #3 Codex transport exit or fatal failure still detaches the runner
- [ ] #4 Tests cover both paths
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
