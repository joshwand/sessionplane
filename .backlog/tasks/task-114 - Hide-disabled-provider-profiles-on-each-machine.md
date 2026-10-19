---
id: TASK-114
title: Hide disabled provider profiles on each machine
status: Done
assignee:
  - '@codex'
created_date: '2026-10-02 06:03'
updated_date: '2026-10-19 18:13'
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
- [x] #1 A machine-local control hides disabled profiles from new provider selections without syncing the choice to other machines.
- [x] #2 Disabled profiles remain editable and can be re-enabled without losing configuration or credentials.
- [x] #3 Existing sessions and configured primary/fallback references have explicit, tested behavior when a referenced profile is disabled; no silent endpoint changes occur.
- [x] #4 All provider selection surfaces use consistent filtering, with regression tests and canonical documentation.
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Add machine-local disabled-profile persistence and filter all new selections; retain definitions and resume behavior. 2. Add settings control and reference guard after host contracts land. 3. Verify all selection surfaces and scoped reference behavior; reconcile design.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex; delegated agent settings_visibility committed 3a2412e in feat/settings-visibility. Added machine-only disabled IDs and helpers, filtered new-session/composer choices, retained disabled current label and existing resume, rejected stale/forged disabled selections. Agent typecheck passed; parent independently verified 59 tests across profile-preferences, agent-profile-picker, composer-profiles and session-profiles-restart. Settings enable control/reference guard remains next increment. Task-note merge retained main approval/plan and appended this agent checkpoint through CLI.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] agent bridge_resume committed 3ab3440. Machine visibility host setter validates current raw/effective trimmed references across all available scopes, rejects stale baselines and preserves keys/definitions; incremental removal of disabled fallback references works. Catalog bridge uses saved profiles, separate responses, workspace trust before key/RPC, and request fencing. Parent independently passed 39 host tests (31 service,8 panel). UI integration remains. Task-note merge preserved main metadata and appended checkpoint via CLI.

[01a0fb2c-4458-7671-ac40-a8e12f26a063; codex openrouter_resume] Starting visibility UI increment: confirmed host-owned enable checkbox for saved profiles, disabled nav markers, guarded mutations and navigation to repair primary/fallback references; preserve profile definitions and secrets.

[01a0fb2c-4458-7671-ac40-a8e12f26a063; codex openrouter_resume] Added Enabled on this machine checkbox for selected saved built-in/custom profiles using host setProfileEnabled mutation pipeline/current scope+baseline. Checkbox changes only after confirmed snapshot; validation/storage/conflict errors preserve checked state and definitions/keys. Disabled nav/mobile labels and blocked Use-as-default actions; defaults repair navigation explains all-scope primary/fallback reference removal. Disabled IDs passed to defaults selection filtering by prior catalog checkpoint. Seven focused visibility tests and 14 catalog integration tests pass; webview typecheck and Vite build pass. Initial tests exposed accessible-label whitespace and synthetic disabled-checkbox events; explicit label and handler guard fixed, rerun passed. Parent browser verification and architecture/custom-settings documentation reconciliation on main remain; no memory edits here.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex parent verification: Parent independently passed full workspace build and all 3138 tests (5 opt-in live tests skipped), plus focused tests and isolated Chrome desktop/narrow light/dark settings interaction checks. Adversarial review findings fixed. Canonical reconciliation: _memory/basicTruths/systemArchitecture.md, projectScope.md, repoStructure.md; designs/custom-settings-window.md, model-catalog-discovery.md, session-profile-selection.md. Completed isolated branches merged with ancestry; worktrees cleaned. No release/install performed.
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

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0fb2c-4458-7671-ac40-a8e12f26a063] Machine-local visibility filters new selections, preserves definitions/keys and recorded-session resume, and refuses disabling referenced primary/fallback profiles across available scopes. Browser verified rejection plus successful disable/re-enable after removing references. Parent independently passed full workspace build and all 3138 tests (5 opt-in live tests skipped), plus focused tests and isolated Chrome desktop/narrow light/dark settings interaction checks. Adversarial review findings fixed. Canonical reconciliation: _memory/basicTruths/systemArchitecture.md, projectScope.md, repoStructure.md; designs/custom-settings-window.md, model-catalog-discovery.md, session-profile-selection.md. Completed isolated branches merged with ancestry; worktrees cleaned. No release/install performed.
<!-- SECTION:FINAL_SUMMARY:END -->
