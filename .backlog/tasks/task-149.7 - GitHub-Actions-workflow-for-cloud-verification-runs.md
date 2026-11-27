---
id: TASK-149.7
title: GitHub Actions workflow for cloud verification runs
status: In Progress
assignee:
  - '@claude'
created_date: '2026-11-27 04:33'
updated_date: '2026-11-27 05:20'
labels: []
dependencies:
  - TASK-149.4
references:
  - _memory/knowledgeBase/designs/cloud-verification.md
parent_task_id: TASK-149
ordinal: 281152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
workflow_dispatch workflow that runs the verify-cloud script on a GitHub runner against a chosen branch and checklist, with credentials from repository secrets, and uploads the run artifacts. Design: _memory/knowledgeBase/designs/cloud-verification.md
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 workflow_dispatch inputs: branch (or ref) and checklist text; no other triggers
- [ ] #2 Builds the VSIX from the ref, runs the verify-cloud script, and uploads MP4, screenshots, logs and report.json as workflow artifacts
- [ ] #3 E2B_API_KEY and the Claude credential come from repository secrets and never appear in logs
- [ ] #4 One dispatched run against main completes and its artifacts are inspected
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-27 05:20
---
executor: claude
session: a2e64c46-81e2-4890-a394-c67bac0714a8
starting: credential chosen = Pro token from claude setup-token as CLAUDE_CODE_OAUTH_TOKEN secret; delegating workflow authoring to a Sonnet worktree agent. Dispatch test needs the workflow pushed to main and secrets set by the user.
---
<!-- COMMENTS:END -->
