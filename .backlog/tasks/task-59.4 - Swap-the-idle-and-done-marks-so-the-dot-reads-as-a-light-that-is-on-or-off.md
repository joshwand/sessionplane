---
id: TASK-59.4
title: Swap the idle and done marks so the dot reads as a light that is on or off
status: Pending Review
assignee:
  - '@claude'
created_date: '2026-09-05 05:57'
updated_date: '2026-09-05 06:05'
labels: []
dependencies: []
parent_task_id: TASK-59
ordinal: 74000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The sidebar draws done as a filled circle and idle as a hollow ring, which is backwards as a metaphor. idle means a live process is sitting there waiting for a prompt and done means no live process at all, so the live one should be the lit lamp and the finished one the dark one. Swap them: idle filled, done hollow. The marks are in packages/webview/src/sidebar/sidebar.css around lines 415-434 and the tokens they draw from are in packages/webview/src/tokens.css around lines 270-290, both of which carry comments explaining the current choice that will need rewriting to match. The unknown state keeps its dashed ring and must stay distinguishable from the now-hollow done mark.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 idle draws as a filled mark and done draws as a hollow one
- [x] #2 The unknown mark stays visually distinct from the done mark now that both are hollow
- [x] #3 Comments in tokens.css and sidebar.css describe the marks as they now are, with the reasoning for the lit/unlit reading
- [x] #4 Existing webview tests pass and any that assert the old mark are updated
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Swap fill and border in sidebar.css so idle is filled and done is a hollow ring. Rename tokens in tokens.css: dot-done becomes dot-idle fill, dot-idle-border becomes dot-done-border ring. Keep dot-unknown-border pointing at dot-done-border so unknown stays distinguished from done by dash pattern. Rewrite comments for lit and unlit reasoning. Update token-contrast test references. Verify sidebar-view test, webview suite, full workspace build and test.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[786630eb-ad36-44e8-8b27-43b47376cfad] Swapped the marks: idle now filled (va-dot-idle), done now a hollow ring (va-dot-done-border). Unknown keeps its dashed ring against done solid ring, same shape-based distinction that used to separate idle from unknown. Renamed tokens.css dot-done to dot-idle and dot-idle-border to dot-done-border; updated their comments and sidebar.css comments for lit and unlit reasoning. Updated packages/webview/test/token-contrast.test.ts references from dot-done to dot-idle. Verified sidebar-view.test.tsx (142 tests), webview package suite (825 tests), and full workspace build plus pnpm -r test (2066 tests passed, 4 opt-in live tests skipped, no failures).
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-05 06:03
---
executor: claude
session: 786630eb-ad36-44e8-8b27-43b47376cfad
starting: swapping idle/done marks in sidebar.css and tokens.css so idle draws filled and done draws hollow
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Swapped the idle/done marks in packages/webview/src/sidebar/sidebar.css: idle now draws filled (background: var(--va-dot-idle)), done now draws as a hollow ring (border: solid var(--va-dot-done-border)), reusing the exact ring mechanism idle used before. Renamed the corresponding tokens.css tokens (dot-done to dot-idle fill; dot-idle-border to dot-done-border ring) and rewrote both files' comments for the lit/unlit reasoning. Unknown keeps its dashed ring against done's now-solid ring, the same dash-vs-solid distinction that previously separated idle from unknown, not freshly pixel-verified but structurally identical to the accepted prior mechanism. Updated token-contrast.test.ts references from dot-done to dot-idle. Verified: sidebar-view.test.tsx 142 passed, webview package suite 825 passed, full pnpm -r build succeeded, full pnpm -r test 2066 passed / 4 opt-in live skipped, 0 failed.
<!-- SECTION:FINAL_SUMMARY:END -->
