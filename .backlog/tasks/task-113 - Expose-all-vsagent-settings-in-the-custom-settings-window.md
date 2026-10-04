---
id: TASK-113
title: Expose all vsagent settings in the custom settings window
status: In Progress
assignee:
  - '@codex'
created_date: '2026-10-02 06:02'
updated_date: '2026-10-04 05:49'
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
1. Document the expanded setting inventory, navigation, scope behavior, and catalog dependencies for product review. 2. After review, delegate bounded host, defaults-form and advanced-profile increments in isolated worktrees. 3. Review, independently verify and merge each increment; reconcile canonical documentation.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor: codex; working directory: project main checkout. Researched settings schema, profile resolver, permission rules, settings host and model-list paths. Preparing a concrete design for navigation and profile visibility decisions before implementation.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex, agent settings_host: starting isolated host defaults and advanced-profile contract/service increment in /private/tmp/vsagent-settings-host. Plan: scoped field snapshots and allowlisted save/reset, conflict baselines, advanced validation, narrow host tests; parent reconciles memory on main.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex, agent settings_host: host checkpoint implements typed scoped defaults, allowlisted save/reset, permission clamp display and conflict checks, sparse advanced profile fields and explicit field reset. Extension TypeScript project build and settings service/panel tests verified; 30 tests. Parent must reconcile custom-settings-window.md and systemArchitecture.md on main to describe new host capabilities, defaults/reset contract, advanced forms and remaining UI/catalog/visibility scope. No memory edits made in worktree.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-02 06:03
---
executor: codex
session: 01a0fb2c-4458-7671-ac40-a8e12f26a063
Design checkpoint: expanded canonical settings design with the complete inventory, CLI-auth/default-provider distinction, scope/reset rules, advanced fields, and catalog boundaries. Awaiting review of navigation and disabled-profile reference semantics; no implementation started. systemArchitecture.md was reviewed and remains accurate for shipped behavior.
---
<!-- COMMENTS:END -->
