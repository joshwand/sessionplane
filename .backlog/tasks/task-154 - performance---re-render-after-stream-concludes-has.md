---
id: TASK-154
title: >-
  performance - re-render after stream concludes has huge blank time while
  re-rendering
status: In Progress
assignee:
  - '@claude'
created_date: '2026-11-28T06:05:00Z'
updated_date: '2026-12-01T19:54:21Z'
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

[d8802956-41a9-46d6-9f4f-59e0ef590bae] Webview live-row handoff on branch worktree-agent-a95afde911d8bda44 (300006d plus doc-placement fix). Live row survives idle/done/needs-input until persisted assistant-text/thinking or user append, error/unknown status, first delta of a new turn, or LIVE_HANDOFF_TIMEOUT_MS (15s). test/live-handoff.test.tsx 5 tests; agent reported webview suite 63 files/1196 tests and build passing. Not merged; awaiting daemon branch, orchestrator verification and review. Note: agent worktree branched from cc4a701 (27 commits behind main) and could not see TASK-154.

[d8802956-41a9-46d6-9f4f-59e0ef590bae] (parent session; executor claude, delegated agent worktree-agent-a6ffea6c02d7534fe) Daemon turn-end drain implemented on that branch: server.ts onStatus idle calls SessionFeed.drainAtTurnEnd() (immediate drain plus one follow-up after TURN_END_FOLLOWUP_DRAIN_MS=250). Test: packages/daemon/test/feed-turn-end.test.ts (3 tests pass). Watcher: watchPath watches the single jsonl file, no re-arm after replace; append-only CLI writes make this fine, but a replaced inode would silently fall back to the 5s poll. Not merged yet.

[d8802956-41a9-46d6-9f4f-59e0ef590bae] Integration branch task-154-integration (7865c30) merges webview branch (300006d, b8eff8f, 3f154d9) and daemon branch (5037806). Review fixes in 3f154d9: clear live row on snapshot of another session or a non-running snapshot; user append clears only a settled row. 6 tests added (11 in live-handoff), 3 confirmed failing without the fix. Orchestrator runs: pnpm -r build exit 0; protocol 85, session-view 75, transcript 257, webview 1206, extension 748 pass; daemon 1326 pass / 1 fail (task-tree-rpc Codex lifecycle scan count 9 vs 6), the failing file passed 3/3 alone. Not tested: server wiring of drainAtTurnEnd, real-app behavior. Awaiting merge approval.

[d8802956-41a9-46d6-9f4f-59e0ef590bae] Local live timing evidence (real built daemon over WS, haiku, 5 short text turns per side, performance.now ms). Files: [measure.mjs, baseline.txt, integration.txt](../../docs/verify-evidence/TASK-154/local-timing/).

| side | build | median append-idle | median append-lastDelta | median append-diskWrite |
|---|---|---|---|---|
| baseline | main 21e6dfc | 50 | 72 | 65 |
| fix | task-154-integration 376783e | 0 | 24 | 22 |

Baseline per-turn append-idle: -47, -213, 50, 51, 51. Fix: 0, -5, 0, 0, 0. Baseline delivery fits the fs.watch 50ms debounce; fix delivery fits the idle-triggered drain. The reported >3s vanish was NOT reproduced: fs.watch fired on every baseline turn and the worst gap was 51ms. The daemon-side fix removes about 50ms; the cause of the multi-second blank remains unexplained (candidates: webview render/mount cost at settle in long sessions, a missed watch falling to the 5s poll, or something else). Not tested: long sessions, tool-heavy turns, the 250ms follow-up drain in isolation, on-screen behavior.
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
