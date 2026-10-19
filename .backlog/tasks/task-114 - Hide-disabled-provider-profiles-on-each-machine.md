---
id: TASK-114
title: Hide disabled provider profiles on each machine
status: In Progress
assignee:
  - '@codex'
created_date: '2026-10-02 06:03'
updated_date: '2026-10-19 17:59'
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
1. Add machine-local disabled-profile persistence and filter all new selections; retain definitions and resume behavior. 2. Add settings control and reference guard after host contracts land. 3. Verify all selection surfaces and scoped reference behavior; reconcile design.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex; delegated agent settings_visibility committed 3a2412e in feat/settings-visibility. Added machine-only disabled IDs and helpers, filtered new-session/composer choices, retained disabled current label and existing resume, rejected stale/forged disabled selections. Agent typecheck passed; parent independently verified 59 tests across profile-preferences, agent-profile-picker, composer-profiles and session-profiles-restart. Settings enable control/reference guard remains next increment. Task-note merge retained main approval/plan and appended this agent checkpoint through CLI.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] agent bridge_resume committed 3ab3440. Machine visibility host setter validates current raw/effective trimmed references across all available scopes, rejects stale baselines and preserves keys/definitions; incremental removal of disabled fallback references works. Catalog bridge uses saved profiles, separate responses, workspace trust before key/RPC, and request fencing. Parent independently passed 39 host tests (31 service,8 panel). UI integration remains. Task-note merge preserved main metadata and appended checkpoint via CLI.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-02 06:03
---
executor: codex
session: 01a0fb2c-4458-7671-ac40-a8e12f26a063
Captured requested machine-local visibility. Proposed semantics in custom-settings-window.md retain disabled definitions and existing session resume; require removing default/fallback references before disabling. Awaiting product review; no implementation started.
---

created: 2026-10-04 05:40
---
executor: codex
session: 01a0fb2c-4458-7671-ac40-a8e12f26a063
starting: User approved requiring default/fallback reference removal before disabling, while preserving existing sessions.
---
<!-- COMMENTS:END -->
