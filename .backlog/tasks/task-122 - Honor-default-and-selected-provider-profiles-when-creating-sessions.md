---
id: TASK-122
title: Honor default and selected provider profiles when creating sessions
status: Done
assignee:
  - '@codex'
created_date: '2026-10-19 18:00'
updated_date: '2026-10-19 18:13'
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
Ordinary New Session chooses Claude or Codex and uses its configured default. New Session with Provider offers explicit choices with the enabled default first. Preserve the selected profile through runner launch, session metadata, updates, persistence and resume.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Each agent group lists its enabled configured default first, including CLI authentication when that is the default; disabled profiles stay filtered.
- [x] #2 An explicitly selected profile reaches the runner and the session window shows the actual selected profile, without silently switching to CLI authentication.
- [x] #3 Tests cover creation and subsequent session update/resume with and without a fallback chain; CLI authentication remains an explicit supported choice.
- [x] #4 Ordinary New Session, New Session Here and New Session in Another Workspace use the configured default automatically; New Session with Provider is the separate explicit picker. Missing, disabled or changed defaults cannot silently switch authentication.
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Correct configured-default ordering in each New Session agent group. 2. Trace selected profile through create, runner context, session projection and resume; fix the loss or incorrect display with regressions. 3. Independently verify both increments, merge and reconcile provider design.

User clarification: ordinary New Session chooses the agent and automatically uses its configured default profile. Add a separate New Session with Provider command for explicit profile selection; default-first ordering applies to that picker.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex parent: user clarified ordinary New Session must automatically use the default; current manifest has no separate provider command. Assigned isolated command split and regressions to advanced_resume, retaining explicit picker ordering.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex agent bridge_resume: a3a47ee preserves solo profile identity in session projections/persistence and Codex thread ID remap. Agent verified 57 daemon tests, 16 extension tests and daemon compilation. Parent independently verified all 17 profile-set RPC tests. Main plan preserves subsequent user command clarification; architecture/design reconciliation remains.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex agent advanced_resume: 2cf18d8 orders explicit picker by default; f010946 makes ordinary New Session agent-only using configured profile/model and adds New Session with Provider; 0e055bb covers actual registered routing for all four entry points. Missing/disabled/incompatible/changed defaults refuse silently changed authentication. Agent verified build and 57 targeted tests; parent independently passed 33 picker tests plus command routing test.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex parent verification: Parent independently passed full workspace build and all 3138 tests (5 opt-in live tests skipped), plus focused tests and isolated Chrome desktop/narrow light/dark settings interaction checks. Adversarial review findings fixed. Canonical reconciliation: _memory/basicTruths/systemArchitecture.md, projectScope.md, repoStructure.md; designs/custom-settings-window.md, model-catalog-discovery.md, session-profile-selection.md. Completed isolated branches merged with ancestry; worktrees cleaned. No release/install performed.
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

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0fb2c-4458-7671-ac40-a8e12f26a063] Normal creation commands use configured defaults; explicit provider command orders defaults first. Solo selected-profile identity now appears in session metadata, persists across daemon restart and follows Codex ID remap. Command routing and create/update/list/subscribe/restart/resume regressions pass. Parent independently passed full workspace build and all 3138 tests (5 opt-in live tests skipped), plus focused tests and isolated Chrome desktop/narrow light/dark settings interaction checks. Adversarial review findings fixed. Canonical reconciliation: _memory/basicTruths/systemArchitecture.md, projectScope.md, repoStructure.md; designs/custom-settings-window.md, model-catalog-discovery.md, session-profile-selection.md. Completed isolated branches merged with ancestry; worktrees cleaned. No release/install performed.
<!-- SECTION:FINAL_SUMMARY:END -->
