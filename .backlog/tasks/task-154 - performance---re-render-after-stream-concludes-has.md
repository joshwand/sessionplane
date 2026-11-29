---
id: TASK-154
title: >-
  performance - re-render after stream concludes has huge blank time while
  re-rendering
status: In Progress
assignee:
  - '@claude'
created_date: '2026-11-28T06:05:00Z'
updated_date: '2026-11-29T06:44:00Z'
labels:
  - performance
  - ux
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
After a Claude turn finishes streaming, the last assistant message vanishes and reappears more than 3 seconds later. Root cause (static diagnosis): the webview drops the live streaming row on the idle status broadcast, before the persisted item arrives through fs.watch or the 5s poll fallback.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Streamed assistant text stays visible from the end of the stream until the persisted item replaces it, with no vanish interval
- [ ] #2 A stale live row is cleared on new turn, error, or a safety timeout
- [ ] #3 Daemon drains the session feed at turn end so the persisted item does not wait on the 5s poll fallback
- [ ] #4 Webview test covers the idle-then-append handoff; daemon test covers the turn-end drain
- [ ] #5 systemArchitecture.md Claude rendering section reconciled
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Webview: keep the live row through the idle transition; clear it when the persisted assistant-text/thinking item appends, when a new turn starts, on error, or after a safety timeout. Add test/live-handoff.test.tsx.
2. Daemon: drain SessionFeed when the runner reports result/idle so turn-end arrival does not depend on fs.watch or the 5s poll. Add a feed/server test.
3. Optional mitigations: seed the settled row height from the live row measurement; memoize ChatItemView and the DelegationProvider value.
4. Reconcile systemArchitecture.md (Claude rendering) and affected designs.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[d8802956-41a9-46d6-9f4f-59e0ef590bae] Diagnosis (static, not reproduced): webview App.tsx session handler clears the live streaming row on any non-running status (setLive(undefined) when status !== running), so the idle broadcast at turn end removes streamed text before the persisted assistant item arrives via fs.watch (50ms debounce) or the 5s poll fallback (watch.ts DEFAULT_POLL_MS). The append handler also clears live, so the gap lasts from idle until append. Secondary: the live row (key "live") swaps to the item-id row with an 80px size estimate, which can cause a scroll jump; ChatItemView is not memoized and the DelegationProvider value is rebuilt every render. No test covers the overlay-to-settled handoff.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-29T06:42:17Z

---

executor: claude
session: d8802956-41a9-46d6-9f4f-59e0ef590bae
starting: diagnose blank interval between end of streaming and settled transcript render

---
<!-- COMMENTS:END -->
