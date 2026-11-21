---
id: TASK-116
title: >-
  Blocking cards (question, permission, plan) are height-capped, scrollable and
  drag-resizable
status: Done
assignee:
  - '@claude'
created_date: '2026-10-04 05:15'
updated_date: '2026-11-21 02:08'
labels: []
dependencies: []
ordinal: 225152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Question (AskUserQuestion), permission and plan cards render in the bottom dock (.dock, max-height --dock-max-height 75%) with no internal scrolling, so a long question can cover most of the transcript the user needs to read to answer it. Decided with the user: all blocking cards share one behaviour and one saved height; by default a card fits its content up to 40 percent of the panel height, and its body scrolls past that while the header and answer/action buttons stay visible; a top-edge drag handle (same interaction as the composer's TASK-30 handle) sets the card height, persisted in localStorage, double-click resets to the default.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 With no saved height a card is as tall as its content, up to 40 percent of the panel height
- [x] #2 Past the cap the card body (questions, options, permission input, plan text) scrolls; header and action/submit buttons remain visible without scrolling
- [x] #3 A drag handle on the card's top edge resizes it with pointer events, clamped to a sensible minimum and the dock maximum, and is keyboard or double-click resettable to the default
- [x] #4 The dragged height is shared by question, permission and plan cards and persists across webview reloads via localStorage, with the same in-memory fallback as the composer height
- [x] #5 Interacting inside the card (selecting options, typing an Other answer) does not change its height or scroll the transcript
- [x] #6 Unit tests in packages/webview/test cover default cap, scroll region, drag, persist/restore and reset; pnpm -r test passes
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Sonnet implementer (parent session 9db3762c-31f9-4ac3-9a31-618714274266). 1) New src/BlockingCardFrame.tsx: shared frame with top-edge handle, fixed header, scrolling body, fixed actions, plus a saved-height store (localStorage vsagent.blockingCardHeight, in-memory fallback) shared by all card kinds. 2) permissions.tsx cards render through the frame. 3) CSS: card flex column, max-height token --blocking-card-max-height 40vh, body scroller, handle style. 4) Tests in test/blocking-card-resize.test.tsx. Composer hook extraction skipped; duplicated minimally.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[9db3762c-31f9-4ac3-9a31-618714274266] sonnet implementer: commit 18fce65 adds packages/webview/src/BlockingCardFrame.tsx (shared handle, header, scrolling body, actions; shared vsagent.blockingCardHeight store), permissions.tsx cards use it, CSS and --blocking-card-max-height (40vh) token, test/blocking-card-resize.test.tsx (12 tests). webview tsc clean, 951 webview tests pass. Composer hook not extracted (duplicated minimally). Only one card is visible in the blocking bar at a time (others hidden), so no stacking. No _memory design describes the permission/ask card layout; none needs updating. Not verified in a real browser.

[9db3762c-31f9-4ac3-9a31-618714274266] sonnet implementer: review fixes. Max fraction 0.5; .blocking-bar-body no longer scrolls (flex column), cards shrink and only .permission-card-body scrolls; handle moved inside card (top 0) with touch-action none; tests for rendered offsetHeight and window-resize re-clamp. 953 webview tests pass, tsc clean.

[9db3762c-31f9-4ac3-9a31-618714274266] orchestrator: Sonnet review of 18fce65 confirmed a 75% drag clamp that squeezed the composer, nested scrollers (.blocking-bar-body plus card body) that could scroll the actions out of view, and a half-clipped handle; fixed in fb361ff (0.5 clamp, card shrinks in a flex chain so only .permission-card-body scrolls, handle inside card, touch-action none). Merged to main; pnpm -r build exit 0; pnpm -r test all green: protocol 66, session-view 75, transcript 213, webview 953 (blocking-card-resize 14), daemon 1107 passed + 5 skipped, extension 454. Docs: repoStructure.md lists BlockingCardFrame.tsx; systemArchitecture.md and designs describe no card layout, no update needed. Unverified: real VS Code webview layout; AC5 transcript-scroll part rests on height-unchanged tests plus App re-pinning only on dock resize. Deferred: keyboard-operable separator; uncapped waiting-rows list. Left In Progress pending a manual check.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-20: confirmed 3c20828 is on main; owner chose to close.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-04 05:15
---
executor: claude
session: 9db3762c-31f9-4ac3-9a31-618714274266
starting: delegate to a Sonnet implementer in a worktree
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Question, permission and plan cards render through a shared BlockingCardFrame: content height up to 40 percent of the panel, only the card body scrolls with header and actions fixed, top-edge drag handle clamped to 50 percent with reset, height shared and persisted in localStorage (vsagent.blockingCardHeight). Review fixes in fb361ff. Verified on main with pnpm -r build and pnpm -r test all green (blocking-card-resize 14 tests, jsdom). Closed on the owner's decision.
<!-- SECTION:FINAL_SUMMARY:END -->
