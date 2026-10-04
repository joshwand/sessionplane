---
id: TASK-9.3
title: 'Spike: evaluate AHP for the daemon-to-client protocol'
status: To Do
assignee: []
created_date: '2026-10-04 05:28'
labels:
  - lifecycle
  - spike
  - design
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
parent_task_id: TASK-9
ordinal: 229152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Decision 6.9 item 7: bounded evaluation of Microsoft's Agent Host Protocol (https://microsoft.github.io/agent-host-protocol/) as a replacement for vsagent's WebSocket JSON-RPC between daemon and clients. No adoption commitment; supervisor work does not wait on it.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Maps AHP snapshot, fromSeq replay and confirmation state onto vsagent sessions, feeds and permissions, listing gaps
- [ ] #2 Assesses the TypeScript SDK's maturity and AHP's existing Claude and Codex adapters against vsagent's runners
- [ ] #3 Assesses overlap between VS Code's built-in agent host and vsagent's purpose
- [ ] #4 Recommendation recorded in agent-lifecycle.md section 6.9 for review
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
