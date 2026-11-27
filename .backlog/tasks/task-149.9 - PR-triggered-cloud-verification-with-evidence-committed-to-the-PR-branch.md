---
id: TASK-149.9
title: PR-triggered cloud verification with evidence committed to the PR branch
status: To Do
assignee: []
created_date: '2026-11-27 05:47'
labels: []
dependencies:
  - TASK-149.8
references:
  - _memory/knowledgeBase/designs/cloud-verification.md
parent_task_id: TASK-149
ordinal: 284152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
When a PR from a branch in this repo gets the 'verify' label, run the verify-cloud workflow on the PR head, commit the cited screenshots and the evidence notes for the task named in the PR title to the PR branch, and post the evidence table as a PR comment with the MP4 artifact link. Merging the PR brings code and evidence into main together. The dispatch-only workflow stays as the core and is reused. Afterwards agents open PRs instead of merging worktree branches locally (AGENTS.md update in TASK-149.6). Design: _memory/knowledgeBase/designs/cloud-verification.md
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Workflow triggers on pull_request labeled 'verify' for same-repo branches only; fork PRs never receive secrets
- [ ] #2 Task id comes from the PR title and the checklist from a fenced block in the PR body, falling back to a checklist file
- [ ] #3 Evidence PNGs and the task-notes update are committed to the PR branch with the minimum permissions needed
- [ ] #4 A PR comment shows the per-item table with screenshots and links the MP4 artifact
- [ ] #5 One real PR run is reviewed end to end, including the rendered task notes after merge
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
