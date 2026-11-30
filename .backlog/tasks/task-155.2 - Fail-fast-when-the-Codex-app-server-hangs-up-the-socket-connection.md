---
id: TASK-155.2
title: Fail fast when the Codex app-server hangs up the socket connection
status: To Do
assignee: []
created_date: '2026-11-28 06:21'
labels:
  - bug
  - codex
dependencies: []
parent_task_id: TASK-155
ordinal: 287152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
codex-socket.ts retries the WebSocket connect every CODEX_SOCKET_RETRY_INTERVAL_MS until CODEX_SOCKET_CONNECT_TIMEOUT_MS (15 s) even when the server accepted the socket and closed the connection, which is what Codex CLI 0.153.4 does. Distinguish "socket not bound yet" from "connected then hung up", fail promptly on the latter, and include the CLI version and CODEX_SOCKET_TESTED_VERSION (0.160.0) in the error.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A server that accepts then hangs up fails the connect in about one second
- [ ] #2 The error names the resolved codex executable, its version and the tested minimum
- [ ] #3 A server that is still binding its socket keeps the existing retry behaviour
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
