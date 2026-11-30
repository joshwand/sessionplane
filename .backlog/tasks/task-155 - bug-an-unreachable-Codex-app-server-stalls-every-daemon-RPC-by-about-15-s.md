---
id: TASK-155
title: 'bug: an unreachable Codex app-server stalls every daemon RPC by about 15 s'
status: To Do
assignee: []
created_date: '2026-11-28 06:21'
labels:
  - bug
  - performance
  - codex
dependencies: []
priority: high
ordinal: 285152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
With a Codex CLI older than the socket-tested release on the daemon PATH (observed: 0.153.4 from a stale npm global under asdf nodejs 23.11.0 shadowing Homebrew 0.166.0), `codex app-server --listen unix://` accepts the socket but hangs up the WebSocket. `daemon.status` and `sessions.list` await `CodexCatalog.getAvailability()` through a pool lease; the connect retries until `CODEX_SOCKET_CONNECT_TIMEOUT_MS` (15 s), the transport is closed, and the next call relaunches and waits again. Measured 2026-11-27 against the running daemon: daemon.status 15,027 ms, sessions.list 15,128 ms, at about 1% CPU. After removing the stale CLI: 2 ms and 1.3-1.7 s. Claude-only users pay the stall on every session open and get an irrelevant Codex warning toast. Related: TASK-118 (daemon startup and UI connection time).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 No daemon RPC that is not Codex-specific waits on Codex app-server availability
- [ ] #2 A Codex app-server that cannot serve the socket protocol is reported within about one second, not after the 15 s connect timeout
- [ ] #3 Codex availability problems are not surfaced to the user unless a Codex session is in use
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
