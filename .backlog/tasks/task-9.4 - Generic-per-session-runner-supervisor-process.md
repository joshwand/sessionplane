---
id: TASK-9.4
title: Generic per-session runner supervisor process
status: To Do
assignee: []
created_date: '2026-10-04 05:48'
labels:
  - lifecycle
  - daemon
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
parent_task_id: TASK-9
ordinal: 232152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Agent-lifecycle section 6.9 decisions 1, 4 and 5: a supervisor process that owns one runner's stdio child so the runner outlives daemon restarts and crashes. It parses no provider protocol. It logs all child output to an append-only on-disk log, serves a local socket where the daemon attaches, acknowledges offsets, writes input and receives exit events, and replays from the last acknowledged offset on attach. The prototype in spikes/claude-reattach/supervisor.mjs is a reference only.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A supervisor started for a stdio command keeps the child running after the attaching client exits, and a new client can attach and exchange input and output with it
- [ ] #2 On attach, output written since the client's last acknowledged offset is replayed in order, including output produced while no client was attached
- [ ] #3 The output log is bounded on disk with a stated retention rule, and a client whose acknowledged offset predates retention is told so rather than silently given a partial replay
- [ ] #4 The daemon can enumerate live supervisors after its own restart and verify each one's identity (pid plus process start time) before attaching
- [ ] #5 The supervisor exits when its child exits, on an explicit stop, or after a configurable idle timeout with no attached client and no input; the child is terminated on stop and timeout
- [ ] #6 Contains no provider-specific parsing, verified by tests driving it with a non-Claude stdio program
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
