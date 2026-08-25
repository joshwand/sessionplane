---
id: TASK-18
title: Codex core-loop parity
status: To Do
assignee: []
created_date: '2026-08-24 06:05'
labels:
  - codex
  - parity
dependencies: []
type: feature
ordinal: 18000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Reach core-loop parity for Codex with graceful absence rather than feature-for-feature equivalence. Follow C0-C13 in ../knowledgeBase/designs/codex-parity.md, merging each increment before the next. Decisions still needed: cost readout, fork, skew policy, search merge, and not-installed presentation.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 C0-C13 are delivered in the design's sequence
- [ ] #2 Codex absence and signed-out states degrade gracefully
- [ ] #3 Claude-only affordances are hidden for Codex sessions
- [ ] #4 A real Codex binary and Alex's Extension Host acceptance validate the completed loop
<!-- AC:END -->
