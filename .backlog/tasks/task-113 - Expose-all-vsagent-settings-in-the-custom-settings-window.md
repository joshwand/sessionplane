---
id: TASK-113
title: Expose all vsagent settings in the custom settings window
status: In Progress
assignee:
  - '@codex'
created_date: '2026-10-02 06:02'
updated_date: '2026-10-19 17:59'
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
- [ ] #1 Claude and Codex each have discoverable defaults including CLI authentication and an editable default model; primary profile and ordered fallback settings are editable.
- [ ] #2 Every supported vsagent setting and advanced profile field can be maintained inside the custom window, with inherited values, reset behavior and supported scopes made explicit.
- [ ] #3 Existing permission restrictions, sparse profile overrides, secret handling and stale-edit protection remain intact; edits do not change active sessions.
- [ ] #4 Host and UI tests, full build and tests, browser interaction checks, and canonical documentation reconciliation verify the delivered behavior.
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Implement scoped defaults and advanced-profile host contracts. 2. Implement machine-local visibility and consistent selection guards. 3. Expose daemon model catalogs through additive requests and wire settings consumers. 4. Implement defaults and advanced-profile forms, review, independently build/test, integrate and reconcile documentation.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor: codex; working directory: project main checkout. Researched settings schema, profile resolver, permission rules, settings host and model-list paths. Preparing a concrete design for navigation and profile visibility decisions before implementation.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex; agent settings_host committed e197ca6. Scoped defaults save/reset, safe malformed-value snapshots, inherited/effective permission display, advanced profile fields and sparse reset validation are implemented. Parent reviewed code and independently verified targeted host tests and TypeScript. UI and catalog/visibility bridge remain next increments. Task-history merge preserved main approval and plan, with this delegated checkpoint appended through CLI.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex; agent settings_visibility; starting Session defaults UI increment in /private/tmp/vsagent-settings-defaults-ui.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex; agent settings_visibility; Session defaults UI checkpoint: new landing/nav section, Claude/Codex primary provider and manual model fields, ordered fallback editing with missing-reference retention, and shared requested/effective permission display. Each setting saves/resets independently; only one default draft at a time; dirty navigation/scope/external-refresh guards retain edits and block stale save. Folder support follows host flags. Existing provider/environment forms remain tested. Verified webview production build, 8 defaults tests, 19 provider tests and 7 environment tests (34 total); test count increased by 8. Browser fixture includes default save/reset simulation; parent performs final browser acceptance. SessionDefaults optional disabledProfileIds prop awaits host snapshot wiring; catalog selector is next increment. Reviewed systemArchitecture.md and custom-settings-window.md: parent must reconcile shipped Session defaults landing and behavior on main; no worktree memory edits.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex; agent advanced_resume; starting advanced profile forms in isolated settings-advanced worktree, preserving sparse writes and explicit resetFields.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex; agent advanced_resume; verified advanced-profile checkpoint: expandable per-agent endpoint overrides, Anthropic credential choice, OpenAI-compatible discovery/URL and catalog ID/display/canonical editing with add/remove. Explicit whole-field resetFields share save/discard/dirty/conflict lifecycle. Endpoint writes retain local siblings without copying inherited endpoints; duplicate manual IDs cannot overwrite canonical mappings. Added existing modelDiscovery manifest schema. Webview production build passed; 42 settings tests passed (27 provider including 8 new, 8 defaults, 7 environment; previous 34 retained). Built-in catalog entries remain inherited after removal; reset removes selected scope only. Reviewed systemArchitecture.md and custom-settings-window.md; parent must reconcile advanced forms as implemented and document whole-field reset/inheritance behavior on main. Catalog discovery consumers and machine visibility remain subsequent increments; browser acceptance remains parent integration work.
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
