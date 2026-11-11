---
id: TASK-78.7
title: >-
  Replace private-session transcript fixtures with fixtures recorded from
  non-private sessions
status: To Do
assignee:
  - '@claude'
created_date: '2026-11-11 21:16'
labels: []
dependencies: []
parent_task_id: TASK-78
ordinal: 259152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Some transcript fixtures under packages/transcript/test/fixtures are scrubbed recordings of real sessions from private projects. Identifier scrubbing leaves the conversation text readable. Before the repo goes public, they must be replaced with fixtures recorded from real sessions that contain nothing private, and they must cover the same transcript features (forks, compaction, structured patches, subagent sidecars, and anything else the tests rely on). The TASK-78.6 history rewrite then substitutes the new content for every historical version of the replaced fixture paths.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Each fixture containing private conversation content is identified, along with the transcript features and test assertions that depend on it
- [ ] #2 Replacement fixtures come from real Claude Code sessions about non-private work and pass through scripts/scrub-fixture.mjs
- [ ] #3 The replacements cover every transcript feature the old fixtures exercised; tests are updated to the new content without weakening what they assert
- [ ] #4 No fixture contains private conversation content; a reviewer has read each new fixture
- [ ] #5 The transcript package tests and the full workspace suite pass
- [ ] #6 The list of replaced fixture paths is recorded for the TASK-78.6 history substitution
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
