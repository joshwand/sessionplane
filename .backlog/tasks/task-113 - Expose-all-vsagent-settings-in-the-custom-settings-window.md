---
id: TASK-113
title: Expose all vsagent settings in the custom settings window
status: Done
assignee:
  - '@codex'
created_date: '2026-10-02 06:02'
updated_date: '2026-10-19 18:13'
labels:
  - settings
dependencies: []
references:
  - _memory/knowledgeBase/designs/custom-settings-window.md
type: feature
ordinal: 220152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Expand the custom settings window to cover all vsagent-owned configuration, including Claude and Codex CLI-auth defaults, primary profiles, fallback ordering, shared permission defaults, and advanced profile fields. Preserve existing scoped persistence and permission restrictions. Coordinate model selectors with TASK-89 and machine-local profile visibility separately. Native harness configuration files are outside this scope.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Claude and Codex each have discoverable defaults including CLI authentication and an editable default model; primary profile and ordered fallback settings are editable.
- [x] #2 Every supported vsagent setting and advanced profile field can be maintained inside the custom window, with inherited values, reset behavior and supported scopes made explicit.
- [x] #3 Existing permission restrictions, sparse profile overrides, secret handling and stale-edit protection remain intact; edits do not change active sessions.
- [x] #4 Host and UI tests, full build and tests, browser interaction checks, and canonical documentation reconciliation verify the delivered behavior.
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Implement scoped defaults and advanced-profile host contracts. 2. Implement machine-local visibility and consistent selection guards. 3. Expose daemon model catalogs through additive requests and wire settings consumers. 4. Implement defaults and advanced-profile forms, review, independently build/test, integrate and reconcile documentation.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor: codex; working directory: project main checkout. Researched settings schema, profile resolver, permission rules, settings host and model-list paths. Preparing a concrete design for navigation and profile visibility decisions before implementation.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex; agent settings_host committed c866be5. Scoped defaults save/reset, safe malformed-value snapshots, inherited/effective permission display, advanced profile fields and sparse reset validation are implemented. Parent reviewed code and independently verified targeted host tests and TypeScript. UI and catalog/visibility bridge remain next increments. Task-history merge preserved main approval and plan, with this delegated checkpoint appended through CLI.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex; agent settings_visibility; starting Session defaults UI increment in /private/tmp/vsagent-settings-defaults-ui.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex; agent settings_visibility; Session defaults UI checkpoint: new landing/nav section, Claude/Codex primary provider and manual model fields, ordered fallback editing with missing-reference retention, and shared requested/effective permission display. Each setting saves/resets independently; only one default draft at a time; dirty navigation/scope/external-refresh guards retain edits and block stale save. Folder support follows host flags. Existing provider/environment forms remain tested. Verified webview production build, 8 defaults tests, 19 provider tests and 7 environment tests (34 total); test count increased by 8. Browser fixture includes default save/reset simulation; parent performs final browser acceptance. SessionDefaults optional disabledProfileIds prop awaits host snapshot wiring; catalog selector is next increment. Reviewed systemArchitecture.md and custom-settings-window.md: parent must reconcile shipped Session defaults landing and behavior on main; no worktree memory edits.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] Resumed with explicit user authorization. Integrated host/defaults UI/runtime filtering/catalog APIs remain on main. Unfinished temporary worktrees were removed during interruption; no additional committed work existed on their branches. Recreating bridge, advanced UI and OpenRouter increments in persistent isolated .codex/worktrees directories. Parent executor codex; agents bridge_resume, advanced_resume, openrouter_resume. Preserve existing task114 metadata edit.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] agent advanced_resume committed a94612a: advanced endpoint/credential/discovery/catalog forms with whole-field reset semantics, manifest discovery schema, eight new tests. Agent build and42 settings tests pass. Parent integrating and checking catalog/visibility UI next. Task-history merge preserved resume checkpoint.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex parent verification: Parent independently passed full workspace build and all 3138 tests (5 opt-in live tests skipped), plus focused tests and isolated Chrome desktop/narrow light/dark settings interaction checks. Adversarial review findings fixed. Canonical reconciliation: _memory/basicTruths/systemArchitecture.md, projectScope.md, repoStructure.md; designs/custom-settings-window.md, model-catalog-discovery.md, session-profile-selection.md. Completed isolated branches merged with ancestry; worktrees cleaned. No release/install performed.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-02 06:03
---
executor: codex
session: 01a0fb2c-4458-7671-ac40-a8e12f26a063
Design checkpoint: expanded canonical settings design with the complete inventory, CLI-auth/default-provider distinction, scope/reset rules, advanced fields, and catalog boundaries. Awaiting review of navigation and disabled-profile reference semantics; no implementation started. systemArchitecture.md was reviewed and remains accurate for shipped behavior.
---

created: 2026-10-04 05:40
---
executor: codex
session: 01a0fb2c-4458-7671-ac40-a8e12f26a063
starting: User approved the proposed behavior. Implement complete settings in bounded worktrees, with existing sessions preserved and configured references removed before disabling a profile.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0fb2c-4458-7671-ac40-a8e12f26a063] Complete custom settings coverage matches all 11 manifest settings: Claude/Codex CLI defaults, primary/fallback profiles, shared permissions, advanced provider fields, environment and machine visibility. Sparse scopes, resets, stale edits and secrets have regression coverage. Parent independently passed full workspace build and all 3138 tests (5 opt-in live tests skipped), plus focused tests and isolated Chrome desktop/narrow light/dark settings interaction checks. Adversarial review findings fixed. Canonical reconciliation: _memory/basicTruths/systemArchitecture.md, projectScope.md, repoStructure.md; designs/custom-settings-window.md, model-catalog-discovery.md, session-profile-selection.md. Completed isolated branches merged with ancestry; worktrees cleaned. No release/install performed.
<!-- SECTION:FINAL_SUMMARY:END -->
