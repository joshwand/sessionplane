---
id: TASK-103
title: Check whether a runner dropped on error leaves a live Claude CLI process
status: To Do
assignee: []
created_date: '2026-09-28 18:37'
labels:
  - bug
  - daemon
dependencies: []
ordinal: 210152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
When the daemon's onStatus handler sees 'error'/'exited' it deletes the runner from this.runners and runnerState (packages/daemon/src/server.ts ~4194-4210) but the runner's epoch stays live for self-recovery. In session f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05 the runner errored at 2026-09-28T17:29:05Z and 17:32:25Z (the false error fixed by TASK-102), yet subagent sidecar agent-a5782d4c458a59324.jsonl was written at 17:36:17Z, suggesting the CLI process kept running untracked. Determine whether that happens, and whether such a process should be stopped or re-attached. Filed at user request (d0516402-3756-4f0b-8e49-57b1e704c6f1).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Investigation states, with evidence, whether a CLI process survives a runner being dropped on error
- [ ] #2 If it does, the process is either stopped or re-attached on that path, with a test
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
