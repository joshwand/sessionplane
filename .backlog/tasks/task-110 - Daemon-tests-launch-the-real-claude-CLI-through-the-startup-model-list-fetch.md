---
id: TASK-110
title: Daemon tests launch the real claude CLI through the startup model-list fetch
status: To Do
assignee: []
created_date: '2026-09-29 06:54'
labels: []
dependencies: []
type: bug
ordinal: 217152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
DaemonServer computes default model-list fetchers at startup (computeDefaultModelListFetchers in packages/daemon/src/server.ts ~3553): when claude is on PATH and authenticated it runs fetchClaudeModelListAtStartup, which spawns the real claude CLI (observed: 'claude --output-format stream-json ... --setting-sources=user --no-session-persistence'). About 41 daemon test files construct a server and only one injects modelListFetchers, so running the daemon suite launches the developer's real claude with their user settings: user hooks fire (for example claudio sound hooks ding repeatedly), real credentials are used, and the extra processes load the machine enough that concurrent webview tests time out in pnpm -r test. Tests must never launch real provider CLIs.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Running the daemon test suite launches no claude or codex CLI process on a machine where both are installed and authenticated
- [ ] #2 Tests that exercise the startup model-list fetch still do so against injected or mocked fetchers
- [ ] #3 Production daemon startup still fetches model lists as before; no test-only switch is read from production environment variables unless unavoidable and documented
- [ ] #4 A guard fails the suite if a test tries to spawn a real claude or codex executable
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
