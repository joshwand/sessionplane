---
id: TASK-160
title: GitHub Copilot as a third agent provider
status: To Do
assignee: []
created_date: '2026-12-01T20:35:38Z'
labels:
  - copilot
  - provider
dependencies: []
references:
  - _memory/knowledgeBase/reference/github-copilot.md
  - _memory/knowledgeBase/designs/codex-parity.md
ordinal: 300152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
SessionPlane hosts Claude and Codex sessions; users with Copilot want the Copilot agent itself in the same sidebar and chat panels. GitHub documents the Copilot SDK (MIT, JSON-RPC to the Copilot CLI runtime) as the supported programmatic surface, unlike the undocumented CAPI path in TASK-159. Adding a provider touches the AgentProvider type, a runner, a history feed, item adapters, catalog, status and profiles, comparable to the Codex parity work. Implementation subtasks are created after the spike and design, because the SDK's resume, history and permission behaviour is not fully documented. Related: TASK-9.8 (generic ACP runner) could cover Copilot CLI over ACP instead.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Copilot sessions can be created, listed, resumed and driven from SessionPlane with permission prompts
- [ ] #2 All subtasks are Done or explicitly dropped with a reason
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
