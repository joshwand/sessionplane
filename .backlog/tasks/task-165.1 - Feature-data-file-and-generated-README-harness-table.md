---
id: TASK-165.1
title: Feature data file and generated README harness table
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-02T04:19:19Z'
updated_date: '2026-12-02T04:33:52Z'
labels: []
dependencies: []
references:
  - _memory/knowledgeBase/designs/user-documentation.md
  - _memory/knowledgeBase/designs/user-documentation-tooling.md
parent_task_id: TASK-165
ordinal: 328152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Single source for the harness feature-support matrix (design sections 3 and 7, decision 1).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A YAML feature data file with a schema validates that every harness has a value for every feature, every partial/no has a note, and every evidence path exists
- [ ] #2 A generator writes the README summary table between marker comments and has a --check mode that fails on drift
- [ ] #3 Every cell is verified against code and designs
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
- [ ] #3 Review systemArchitecture.md and affected basic truths and designs against the delivered work; update them or record why no update is needed.
<!-- DOD:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-12-02T04:33:52Z

---

executor: claude
session: cc184a4e-2c74-44f6-9a4f-741219b0e37c
starting: delegating the feature data file and README table generator to a Sonnet worktree agent

---
<!-- COMMENTS:END -->
