---
id: TASK-165.18
title: Publish the docs from the release workflow to sessionplane.sh/docs
status: To Do
assignee: []
created_date: '2026-12-02T04:20:01Z'
labels: []
dependencies:
  - TASK-165.5
references:
  - _memory/knowledgeBase/designs/user-documentation.md
  - _memory/knowledgeBase/designs/user-documentation-tooling.md
parent_task_id: TASK-165
ordinal: 345152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Tooling design decisions 3 and 6.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The tag-push release workflow builds the site and deploys it to GitHub Pages
- [ ] #2 The site is served at sessionplane.sh/docs over HTTPS
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
- [ ] #3 Review systemArchitecture.md and affected basic truths and designs against the delivered work; update them or record why no update is needed.
<!-- DOD:END -->
