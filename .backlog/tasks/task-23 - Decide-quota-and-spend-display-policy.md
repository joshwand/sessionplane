---
id: TASK-23
title: Decide quota and spend display policy
status: To Do
assignee: []
created_date: '2026-08-24 06:09'
labels:
  - decision
  - tokens
  - usage
dependencies: []
type: task
ordinal: 43000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
There is no official Claude quota API. Continue showing real token totals unless Alex explicitly approves using the third-party and stale ~/.claude/.search-index/usage.db. Also decide spend-readout wording without implying false quota remaining.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The UI never presents invented quota-remaining values
- [ ] #2 Alex decides whether the stale third-party usage database may be used
- [ ] #3 Token and spend wording clearly distinguishes measured values from estimates
<!-- AC:END -->
