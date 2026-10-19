---
id: TASK-122
title: Honor default and selected provider profiles when creating sessions
status: In Progress
assignee:
  - '@codex'
created_date: '2026-10-19 18:00'
updated_date: '2026-10-19 18:02'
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
[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex; agent advanced_resume; starting AC1 in isolated provider-default-order worktree. Reordering each New Session agent group around its enabled configured primary, preserving explicit CLI choice and existing credential/visibility guards.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex; agent advanced_resume; AC1 verified checkpoint: New Session groups now list each enabled configured primary first, then explicit CLI authentication and remaining eligible profiles. Empty/missing/disabled primaries leave CLI first; disabled profiles remain absent. Existing default/model/missing-key metadata, credential prompts and stale guards retained. Extension build passed; all 22 agent-profile-picker tests passed, replacing the prior CLI-first expectation and adding both-agent empty/missing/disabled cases (15 prior tests, 22 now). Reviewed systemArchitecture.md and session-profile-selection.md: both currently describe CLI-first ordering and parent must update those passages on main. No runtime launch/display changes in this increment.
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
