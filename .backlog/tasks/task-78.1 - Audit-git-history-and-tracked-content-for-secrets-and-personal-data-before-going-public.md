---
id: TASK-78.1
title: >-
  Audit git history and tracked content for secrets and personal data before
  going public
status: To Do
assignee:
  - '@claude'
created_date: '2026-11-11 18:20'
labels: []
dependencies: []
parent_task_id: TASK-78
ordinal: 253152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The repo is going public with full history kept. Before visibility changes, every commit and every tracked file must be checked for credentials, tokens, emails, personal names, machine-specific home paths and private session content (transcript fixtures are scrubbed real transcripts). Current-tree issues are fixed here; anything that exists only in history is reported for a user decision (rewrite or accept).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A secret scanner (e.g. gitleaks) has been run over all commits on all branches and its findings triaged as real or false positive
- [ ] #2 Transcript fixtures, _memory/, .backlog/, spikes/, docs/ and scripts/ have been reviewed for personal data and machine-specific paths
- [ ] #3 Every real finding in the current tree is fixed, with fixture regeneration through scripts/scrub-fixture.mjs where fixtures are affected, and the test suite still passes
- [ ] #4 History-only findings are listed with commit IDs and file paths in the task notes for a user decision
- [ ] #5 A findings report (without reproducing any secret value) is recorded in the task notes
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
