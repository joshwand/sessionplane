---
id: TASK-143.3
title: Replace both native model selects with a shared searchable combobox
status: Done
assignee:
  - '@claude'
created_date: '2026-11-21 20:09'
updated_date: '2026-11-22 01:54'
labels: []
dependencies:
  - TASK-143.1
  - TASK-143.2
documentation:
  - _memory/knowledgeBase/designs/model-picker.md
parent_task_id: TASK-143
ordinal: 267152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Build one webview combobox and use it in settings/ModelPicker.tsx and ComposerToolbar.tsx in place of the native select elements, so a catalog of several hundred models is navigable. Shortlist behavior (stars and recents) is a separate subtask.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Typing filters by model ID and display name; the list is virtualized and stays responsive with 500 entries
- [x] #2 Arrow keys, Enter and Escape operate the picker, and it exposes combobox ARIA roles
- [x] #3 The current selection is always present, including a saved ID missing from the catalog
- [x] #4 Rows show display name, ID, and context length and pricing when present
- [x] #5 Settings keeps manual-ID entry, Refresh and the catalog source/error status; the composer keeps optimistic selection
- [x] #6 Catalogs at or below the shortlist threshold list every model, matching what the native lists show today
- [x] #7 Component tests cover filtering, keyboard selection and the missing-ID case in both hosts
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Brief 1 (Sonnet, worktree): shared ModelCombobox in packages/webview using the existing @tanstack/react-virtual dependency; filter by ID and display name, virtualized rows, combobox ARIA and keyboard, always-present current/missing selection, metadata rows, optional empty option; component tests incl. 500-entry window. No shortlist or stars (TASK-143.4); with no shortlist every catalog lists all entries (AC6).
2. Brief 2 (settings): ModelPicker.tsx uses the combobox, keeping manual ID, Refresh and source/error status; settings lists live entries so live metadata shows.
3. Brief 3 (composer, parallel with 2): ComposerToolbar.tsx uses the combobox, keeping optimistic selection and current-model-always-pickable.
4. After each: adversarial Sonnet review, full build and suite by orchestrator, --no-ff merge, reconcile model-picker.md and systemArchitecture.md on main, log here.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[a93f2ca5-ecfb-4e92-af21-258279a7445f] No new dependency: @tanstack/react-virtual is already in packages/webview. Brief 1 (combobox component) started.

[a93f2ca5-ecfb-4e92-af21-258279a7445f] Slice 1 merged as ad284e9 (commits 15d8ab0 component, 3ed2519 review fixes). Worktree had been cut from a stale base (2a70d39, 53 commits behind); rebased onto main before review. Adversarial Sonnet review found: Enter after typing selected the retained current/empty row; sub-cent price formatting; no IME guard; disabled-while-open still operable; dangling aria-activedescendant; scrollbar mousedown blur; popup always opened downward; Escape reaching document listeners; local pricing type. All fixed with tests. Full workspace build and suite on the branch: protocol 85, session-view 75, transcript 247, webview 1131, daemon 1308 (+5 skipped), extension 719, all passed. Slices 2 (settings) and 3 (composer) started in parallel.

[a93f2ca5-ecfb-4e92-af21-258279a7445f] Slice 3 (composer) merged as 29a8ea0 (f88de3d swap, 62a630a review follow-ups). Composer keeps host-side unshift of the current model (plain row, no missing label), opens the popup upward, removes overflow:hidden from .toolbar-pickers and lowers picker min-width floors in the existing 520px/420px container queries. Review found no defects beyond the narrow-panel spill (fixed). Full build and suite on the branch: protocol 85, session-view 75, transcript 247, webview 1140, daemon 1308 (+5 skipped), extension 719. Worktrees again started on a stale base; the mandatory base check caught it. Slice 2 (settings) in review.

[a93f2ca5-ecfb-4e92-af21-258279a7445f] Slice 2 (settings) merged as 768a84a (f3092da swap and mergeLiveAndSaved, dd80857 tests, 830e539 review follow-ups: non-selectable rows skipped, trigger titled with model ID, memoized catalog, stale-response hook test; 96385b2 build fix). The first full build failed: with both entries importing ModelCombobox, Vite emitted a shared ModelCombobox.css that no webview host links (vsagent-assert-linkable-stylesheets). Fixed by @import of model-combobox.css from style.css and settings.css; rules verified in dist/main.css and dist/settings.css, absent from sidebar.css. One unreproduced failure of settings-defaults "saves only the edited setting..." in an agent full webview run; passed in 5 isolated runs and every later full run; undiagnosed. Final full build and suite on main 6d1b8f9: protocol 85, session-view 75, transcript 247, webview 1148, daemon 1308 (+5 skipped), extension 719, all passed. AC evidence: 1 model-combobox.test.tsx filter-by-ID/name and 500-item window tests; 2 keyboard/ARIA tests (arrows, Home/End, Enter, Escape, activedescendant, setsize); 3 missing-value row tests in combobox and settings, missing current model in composer-toolbar; 4 metadata row tests in all three files; 5 settings manual ID/Refresh/status tests, composer optimistic selection and re-sync test; 6 settings lists 300 models and composer 40 with an empty query (no shortlist exists, so every size lists all); 7 settings-model-picker.test.tsx and composer-toolbar.test.tsx. Docs: designs/model-picker.md (status, problem, row metadata merge rule, Shared combobox as implemented, remaining work) and basicTruths/systemArchitecture.md (Model lists) in 6d1b8f9. Unverified: real VS Code webview layout (popup placement above the composer, narrow-panel picker widths, settings layout); needs a manual check.

[a93f2ca5-ecfb-4e92-af21-258279a7445f] User found the combobox styling poor (monospace names, 44px rows with dead space, inline name+ID, heavy selection highlight, search input replacing the trigger). Restyle merged as 748a586 (1c07bad, 4a9174c, f8cbf7e): persistent chevron trigger with toolbar/field variants, search input inside the popup, quick-input popup styling, 24/38px rows in the UI font with muted right-aligned metadata and mono ID line, checkmark for current. Review found stale virtualizer sizes on same-length filter changes (fixed via getItemKey and measure()), trigger toggle on engines that do not focus buttons, Shift+Tab, triple accessible name, narrow-viewport width; all fixed with tests. Browser fixture test/model-combobox.visual.html screenshotted in Playwright Chromium, dark and light. Full build and suite on the branch: protocol 85, session-view 75, transcript 247, webview 1155, daemon 1308 (+5 skipped), extension 719. Design doc updated. Still unverified: look in a real VS Code webview, narrow-viewport clamp, high-contrast.

[a93f2ca5-ecfb-4e92-af21-258279a7445f] User reviewed the restyled combobox and approved it ("much better").
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-21 23:08
---
executor: claude
session: a93f2ca5-ecfb-4e92-af21-258279a7445f
starting: orchestrating three Sonnet briefs (shared combobox, settings swap, composer swap)
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Both native model selects are replaced by one shared webview ModelCombobox: substring filtering by ID and display name, virtualized rows with an always-rendered active row, combobox ARIA and keyboard operation, the current value always pickable, and rows with context length and pricing. Settings keeps manual ID, Refresh and the status line and now shows live metadata for saved models; the composer keeps optimistic selection and opens the popup upward. Merges ad284e9, 29a8ea0, 768a84a; docs 6d1b8f9. Verified by component tests in both hosts and the full workspace build and suite on main (webview 1148). Real webview layout awaits a manual check. Session a93f2ca5-ecfb-4e92-af21-258279a7445f.
<!-- SECTION:FINAL_SUMMARY:END -->
