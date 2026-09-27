---
id: TASK-94
title: Interrupt and send cancels the session's background agents
status: To Do
assignee: []
created_date: '2026-09-27 05:37'
labels: []
dependencies: []
type: bug
ordinal: 196152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Using Interrupt and send in the composer on a Claude session that had background subagents running (Agent tool with run_in_background) killed those agents: the parent later received 'Agent ... was stopped by the user and won't be resumed' although the user only intended to interrupt the current turn. Observed 2026-09-27 on session f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05 while a TASK-93 investigation agent was running. Unknown whether the cancellation comes from vsagent's interrupt path (ClaudeSdkRunner interrupt / sessions.interruptAndSend in packages/daemon) or from the Claude SDK's own interrupt semantics; the terminal CLI's Escape interrupts the turn without stopping background agents, which is the expected behavior.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Root cause identified and recorded: vsagent interrupt path versus SDK interrupt semantics
- [ ] #2 Interrupting the current turn (plain interrupt and interrupt and send) leaves running background agents alive and their completions still delivered
- [ ] #3 A test or recorded manual reproduction shows background agents surviving an interrupt
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
