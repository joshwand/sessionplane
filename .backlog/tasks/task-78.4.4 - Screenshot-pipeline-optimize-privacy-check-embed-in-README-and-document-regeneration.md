---
id: TASK-78.4.4
title: >-
  Screenshot pipeline: optimize, privacy-check, embed in README and document
  regeneration
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-01T21:01:07Z'
updated_date: '2026-12-01T23:08:38Z'
labels: []
dependencies:
  - TASK-78.4.3
parent_task_id: TASK-78.4
ordinal: 306152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Finishes the pipeline so a UI change can be followed by one command that refreshes the README images safely.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Images are size-optimized and written to docs/images/
- [ ] #2 The run fails if captured page text contains the real home path, username or an API key prefix
- [ ] #3 The README embeds every image with alt text
- [ ] #4 A short doc explains how to regenerate screenshots, with and without live re-recording
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
- [ ] #3 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
<!-- DOD:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-12-01T23:08:38Z

---

executor: claude
session: bd367283-2052-4d8e-860e-cea2082be935
starting: delegating optimize, page-text privacy check, docs/images, README embeds and regeneration doc to a Sonnet worktree agent

---
<!-- COMMENTS:END -->
