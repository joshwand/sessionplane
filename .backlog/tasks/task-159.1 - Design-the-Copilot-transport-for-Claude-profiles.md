---
id: TASK-159.1
title: Design the Copilot transport for Claude profiles
status: To Do
assignee: []
created_date: '2026-12-01T20:35:09Z'
labels:
  - copilot
  - design
dependencies: []
references:
  - _memory/knowledgeBase/reference/github-copilot.md
parent_task_id: TASK-159
ordinal: 295152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The implementation subtasks need one agreed design before code: how the daemon proxies Claude SDK traffic to CAPI, where the GitHub token comes from and how it refreshes, how SessionPlane identifies itself, and how the at-your-own-risk status is presented. VS Code's agent host is the reference implementation (MIT source, commit in the reference doc).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A design in _memory/knowledgeBase/designs/ covers the loopback proxy (auth between SDK and proxy, base URL discovery, model ID mapping, beta-header policy, count_tokens, streaming and error handling)
- [ ] #2 The design chooses the token source (gh CLI, VS Code GitHub auth, or both), refresh behaviour, and how credentials reach the daemon without being written to disk
- [ ] #3 The design specifies an honest client identity and never impersonates a first-party client
- [ ] #4 The design states how the user opts in and is told the endpoint is undocumented
- [ ] #5 The design lists the remaining subtasks with any changes to their scope, and the user approves it
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
