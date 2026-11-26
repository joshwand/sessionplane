---
id: TASK-149.2
title: 'Build a custom E2B template with VS Code, Node, pnpm and the Claude CLI'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-11-26 07:28'
updated_date: '2026-11-26 08:08'
labels: []
dependencies:
  - TASK-149.1
references:
  - _memory/knowledgeBase/designs/cloud-verification.md
parent_task_id: TASK-149
ordinal: 275152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Bake the per-run setup from the spike into an E2B template so runs start without downloads.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Template definition is in the repo and builds reproducibly with a pinned VS Code version
- [ ] #2 A sandbox from the template reaches a VS Code window without network downloads
- [ ] #3 Measured cold start from the template is recorded in the design
- [ ] #4 Launch with the smallest set of Electron flags that still renders, each removed flag tested once; result recorded in the design
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-26 08:08
---
executor: claude
session: a2e64c46-81e2-4890-a394-c67bac0714a8
starting: delegated to a Sonnet worktree subagent
---
<!-- COMMENTS:END -->
