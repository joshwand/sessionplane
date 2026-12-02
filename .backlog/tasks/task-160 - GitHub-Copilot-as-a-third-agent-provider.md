---
id: TASK-160
title: GitHub Copilot as a third agent provider
status: To Do
assignee: []
created_date: '2026-12-01T20:35:38Z'
updated_date: '2026-12-01T23:11:44Z'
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

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[71b7a38b-08ca-443d-9a21-af33df74cd6c] Per user: Copilot work accumulates on long-running branch task-160-integration (worktree .claude/worktrees/task-160-integration), merged to main only when all subtasks are complete. Subtask branches start from its tip and merge back into it after review. TASK-160.3 merged into it as ec68222; full suite green there (daemon 1365 pass, 5 skipped). Policy recorded in the design, section 10.
<!-- SECTION:NOTES:END -->
