---
id: TASK-165
title: Publish the user documentation site
status: To Do
assignee: []
created_date: '2026-12-02T04:19:14Z'
updated_date: '2026-12-02T06:04:27Z'
labels: []
dependencies: []
references:
  - _memory/knowledgeBase/designs/user-documentation.md
  - _memory/knowledgeBase/designs/user-documentation-tooling.md
ordinal: 327152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
SessionPlane needs user-facing docs beyond the README (installs, authentication, per-harness pages, feature matrix, settings, troubleshooting). TASK-164 produced the plan and the user's decisions: Starlight in a top-level site/, published to sessionplane.sh/docs on GitHub Pages from the tag-push release workflow. Section 6 of user-documentation.md is the step plan these subtasks follow.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Every subtask is Done or explicitly deferred
- [ ] #2 The docs site is published at sessionplane.sh/docs from the release workflow
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
- [ ] #3 Review systemArchitecture.md and affected basic truths and designs against the delivered work; update them or record why no update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[cc184a4e-2c74-44f6-9a4f-741219b0e37c] Work on TASK-165 subtasks integrates on the long-lived branch feature/task-165-docs-site (worktree .claude/worktrees/feature-task-165), cut from main at d06bfca. Subtask worktree branches start from it and merge back after review; it merges to main only with the user's approval. Merged so far: TASK-165.1 and TASK-165.4. When it merges to main: update the link to docs/codex-acceptance.md in _memory/knowledgeBase/designs/codex-parity.md to contributing/codex-acceptance.md, and drop the 'feature branch only' qualifiers in repoStructure.md and user-documentation.md.
<!-- SECTION:NOTES:END -->
