---
id: TASK-9.8
title: Generic ACP runner adapter
status: To Do
assignee: []
created_date: '2026-10-04 05:48'
updated_date: '2026-10-04 05:49'
labels:
  - runners
  - acp
dependencies:
  - TASK-9.4
documentation:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
parent_task_id: TASK-9
ordinal: 236152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Decision 6.9 item 6: new runners (pi, Gemini and others) integrate through one generic Agent Client Protocol runner adapter rather than bespoke adapters; Claude and Codex keep native adapters. The ACP process runs under the generic supervisor so it inherits restart survival where the agent supports it.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 An ACP agent configured as a runner can create a session, run turns, stream output and answer permission requests in a vsagent panel
- [ ] #2 Verified end to end with at least one real ACP agent
- [ ] #3 Whether pi has an ACP adapter (or another integration path) is determined and recorded in agent-lifecycle.md
- [ ] #4 Behaviour after daemon restart is defined for ACP agents, given that ACP has no mid-turn attach
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
