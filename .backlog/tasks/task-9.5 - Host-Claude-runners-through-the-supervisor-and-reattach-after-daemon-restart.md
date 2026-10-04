---
id: TASK-9.5
title: Host Claude runners through the supervisor and reattach after daemon restart
status: To Do
assignee: []
created_date: '2026-10-04 05:48'
updated_date: '2026-10-04 06:26'
labels:
  - lifecycle
  - daemon
  - claude
dependencies:
  - TASK-9.4
documentation:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
parent_task_id: TASK-9
ordinal: 233152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Agent-lifecycle section 6.9: back ClaudeSdkRunner's CLI with the generic supervisor via the SDK spawnClaudeCodeProcess hook, and reattach live sessions when the daemon restarts or crashes. Spike TASK-9.1 proved the mechanism; its findings (cached initialize answer, pending can_use_tool replay under the original request_id, pass-through streams because the SDK treats stream errors as fatal, kill() as detach) are in section 6.9 'Spike results'.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 After a daemon restart during an idle session, the session reattaches to the same CLI process and accepts a new turn without a resume
- [ ] #2 After a daemon restart mid-turn, the turn continues and its remaining output and completion reach the panel
- [ ] #3 A permission request pending at restart reappears in the UI once, and answering it lets the tool run
- [ ] #4 A turn that completes while no daemon is attached is reflected correctly after reattach
- [ ] #5 A later initialize from the SDK is answered from the cached first response, not forwarded to the CLI
- [ ] #6 Verified against a real model turn, not only a mock API
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] Note for implementers: dist/runner-supervisor.js is built by the daemon but packages/extension/esbuild.mjs does not yet copy it into the extension (it copies only job-supervisor).
<!-- SECTION:NOTES:END -->
