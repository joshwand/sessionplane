---
id: TASK-9.10
title: 'Spike: evaluate VS Code Agent Host as the in-sandbox runtime host'
status: To Do
assignee: []
created_date: '2026-11-01 20:52'
labels:
  - spike
  - lifecycle
  - remote
dependencies: []
references:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
  - _memory/knowledgeBase/reference/cloud-runtime/control-planes.md
parent_task_id: TASK-9
ordinal: 250152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
agent-lifecycle.md 6.10 proposes the daemon as control plane and a runtime host inside each cloud sandbox that owns the Claude and Codex processes. Before building that host from the TASK-9.4 supervisor core, determine whether VS Code's Agent Host (code agent host, speaking AHP) can fill the role off the shelf. 6.9 item 7 (TASK-9.3) rejected AHP adoption because turns fail when the host dies and adapters live only in the VS Code repository; memory-preserving sandbox suspend may weaken the first objection. Outcome: a recommendation to adopt, partially adopt, or build, recorded in 6.10.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Determine whether code agent host runs headless on a Linux box or sandbox without a VS Code UI, and record the exact install and launch steps or the blocker
- [ ] #2 Record the license terms and any authentication requirement (Copilot or Microsoft account) for running the host outside VS Code
- [ ] #3 Compare its Claude and Codex adapters against features vsagent uses: background tasks and stopTask, mid-turn input, permission requests, provider profiles and credential overlays, transcript resume
- [ ] #4 Verify reconnect behaviour after a client disconnect mid-turn and after the host process is suspended and resumed, where testable
- [ ] #5 agent-lifecycle.md 6.10 records the result and a recommendation; 6.9 item 7 is updated if its conclusion changes
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
