---
id: TASK-114
title: Hide disabled provider profiles on each machine
status: In Progress
assignee:
  - '@codex'
created_date: '2026-10-02 06:03'
updated_date: '2026-10-04 05:47'
labels:
  - settings
  - providers
dependencies: []
references:
  - _memory/knowledgeBase/designs/custom-settings-window.md
type: feature
ordinal: 221152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Allow built-in and custom provider profiles to be disabled on the current machine so unused endpoints do not clutter provider dropdowns. Retain disabled profiles in the settings editor for re-enabling, and retain their configuration and credentials. Coordinate with the expanded custom settings design.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A machine-local control hides disabled profiles from new provider selections without syncing the choice to other machines.
- [ ] #2 Disabled profiles remain editable and can be re-enabled without losing configuration or credentials.
- [ ] #3 Existing sessions and configured primary/fallback references have explicit, tested behavior when a referenced profile is disabled; no silent endpoint changes occur.
- [ ] #4 All provider selection surfaces use consistent filtering, with regression tests and canonical documentation.
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Runtime increment: add machine-only disabled IDs, filter new selections, preserve existing-session definitions and reject disabled selections/default launches; narrow tests and commit.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex; agent settings_visibility; own thread 01a1056e-7964-78d1-947c-95d905f8d28d; runtime increment: machine-only disabledProviderProfiles schema; global/default-only ID parsing; disabled new-session/switch selection rejection; disabled current composer label retained; full definitions and primary/fallback references preserved for repair and existing-session resume. Refresh VS Code configuration after picker closes to reject stale rows. Verified tsc -b packages/extension and 59 tests across profile preferences, picker, composer and restart suites. Offline dependency install lacked cached tarball; used linked dependency entries with worktree-local @vsagent links and pnpm verify-deps-before-run=false. Architecture and custom-settings-window/session-profile-selection designs reviewed: parent must reconcile machine-local visibility ownership/selection semantics on main after integration. Settings control/reference guard remains parent work; task stays In Progress.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-02 06:03
---
executor: codex
session: 01a0fb2c-4458-7671-ac40-a8e12f26a063
Captured requested machine-local visibility. Proposed semantics in custom-settings-window.md retain disabled definitions and existing session resume; require removing default/fallback references before disabling. Awaiting product review; no implementation started.
---

created: 2026-10-04 05:41
---
executor: codex; parent session: 01a0fb2c-4458-7671-ac40-a8e12f26a063; agent: settings_visibility; starting machine-local runtime filtering in /private/tmp/vsagent-settings-visibility
---
<!-- COMMENTS:END -->
