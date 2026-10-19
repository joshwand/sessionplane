---
id: TASK-122
title: Honor default and selected provider profiles when creating sessions
status: In Progress
assignee:
  - '@codex'
created_date: '2026-10-19 18:00'
updated_date: '2026-10-19 18:03'
labels:
  - providers
dependencies: []
references:
  - _memory/knowledgeBase/designs/session-profile-selection.md
type: bug
ordinal: 238152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
In v0.4.4 the configured Claude/Codex default is not first in the New Session picker, and selecting a profile appears to create a session using CLI authentication. Order each agent group by its configured default and preserve the explicitly selected profile through launch, persistence and session display.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Each agent group lists its enabled configured default first, including CLI authentication when that is the default; disabled profiles stay filtered.
- [ ] #2 An explicitly selected profile reaches the runner and the session window shows the actual selected profile, without silently switching to CLI authentication.
- [ ] #3 Tests cover creation and subsequent session update/resume with and without a fallback chain; CLI authentication remains an explicit supported choice.
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Correct configured-default ordering in each New Session agent group. 2. Trace selected profile through create, runner context, session projection and resume; fix the loss or incorrect display with regressions. 3. Independently verify both increments, merge and reconcile provider design.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex; agent bridge_resume starting AC2/3 in isolated provider-launch-selection. Verified selected profile reaches runner but solo profile is omitted from activeProfileId projection and persistence; fixing identity projection/remap with RPC lifecycle regressions, retaining fallback runtime behavior.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex; agent bridge_resume AC2/3 checkpoint: fixed solo-profile activeProfileId projection/persistence and Codex thread-ID remapping. Selected profile already reached runner; omission made composer show CLI auth. Regression reproduced missing identity before fix. 57 daemon profile/fallback/resume/wiring tests and 16 extension resume/composer tests pass; daemon tsc -b passes. Lifecycle regressions cover create/status/list/subscribe/cold restart/resume and explicit CLI transition with/without fallbacks; Codex ID remap retains identity and persists no secrets. No fallback runtime integration changes. Parent main reconciliation needed in systemArchitecture.md and session-profile-selection.md: solo identity now persists and projects like chain identity; explicit unprofiled resume clears it.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-19 18:00
---
executor: codex
session: 01a0fb2c-4458-7671-ac40-a8e12f26a063
starting: user reported both v0.4.4 provider bugs during settings work; implementing as two bounded isolated increments.
---
<!-- COMMENTS:END -->
