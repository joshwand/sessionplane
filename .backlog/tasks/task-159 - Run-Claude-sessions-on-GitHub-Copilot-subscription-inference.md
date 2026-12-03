---
id: TASK-159
title: Run Claude sessions on GitHub Copilot subscription inference
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-01T20:34:53Z'
updated_date: '2026-12-03T16:13:00Z'
labels:
  - copilot
  - provider
  - claude
dependencies: []
references:
  - _memory/knowledgeBase/reference/github-copilot.md
ordinal: 294152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Users with a GitHub Copilot plan want to run SessionPlane Claude sessions billed to Copilot, as VS Code's own Claude harness does, instead of needing an Anthropic API key or Claude subscription. Copilot's API (CAPI) serves the Anthropic Messages API directly with a GitHub OAuth token as bearer; a 2026-12-01 probe confirmed it with both a gh CLI token and a VS Code GitHub sign-in token while identifying honestly as SessionPlane. The endpoint is undocumented for third parties, so the feature must be opt-in and labelled at the user's risk. Findings are in the linked reference. Subtasks carry the work.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A user can create a Claude session whose inference is billed to their Copilot plan, without an Anthropic credential
- [ ] #2 All subtasks are Done or explicitly dropped with a reason
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-12-03T16:13:00Z

---

executor: claude
session: 6d5b6303-e3d9-43ea-923c-f6cf01f0a64a
starting: cut feature/task-159-copilot-inference from main (worktree .claude/worktrees/feature-task-159); subtask branches start from it. Beginning with TASK-159.1 design.

---
<!-- COMMENTS:END -->
