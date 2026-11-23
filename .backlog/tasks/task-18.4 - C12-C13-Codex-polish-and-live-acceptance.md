---
id: TASK-18.4
title: C12-C13 Codex polish and live acceptance
status: Done
assignee:
  - '@codex'
created_date: '2026-08-24 06:07'
updated_date: '2026-09-05 04:30'
labels:
  - codex
  - parity
  - acceptance
dependencies:
  - TASK-18.3
parent_task_id: TASK-18
type: task
ordinal: 34000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Hide every Claude-only affordance for Codex sessions and validate the full loop against a real codex binary plus Alex's Extension Host acceptance.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Claude-only affordances are absent from Codex sessions
- [x] #2 The integration is exercised against a real Codex binary
- [x] #3 Alex completes the Extension Host acceptance check
- [x] #4 Version skew follows the approved policy
- [x] #5 Codex file changes render multi-file diffs with file navigation.
- [x] #6 Codex subagent activity renders named lanes with status updates instead of raw JSON.
- [x] #7 Both providers expose current-session search with navigation to older matching messages.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Map Codex multi-file changes into rich diff cards and subAgentActivity into subagent cards with accurate state and Codex thread navigation. Add visible current-session transcript search using existing sessions.search and backward-page jump support for both providers. Test mapping, rendered interactions, host routing, and build integrated bundles. Preserve Alex non-gating manual deferrals.

Use shared edit summary presentation for Claude single-file and Codex multi-file payloads; show Edit, filenames and aggregate diff counts; include multi-file edits in folded-group summaries. Verify matching rendered summaries and statuses, then merge worktree with ancestry and rebuild main.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a06efc-c24a-7091-ad1f-6dbda33c35c0 ui_acceptance] Implemented provider-aware fork/diff/command/selection/image-only attachment controls, slash-command draft refusal, tokens-only dollar suppression, settings applicability, availability/version transition notices, preservation of pins during unavailable catalogs, search provider groups/warnings. Webview full suite 795 passed; added search/host capability checks pass; TS checks pass. Extension full suite needs built dist for packaging tests; targeted 20 tests pass. Added opt-in production daemon real CLI smoke test and Alex EDH checklist; real run pending integration; manual acceptance not performed.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] UI and harness integrated a2a978e/0fa2fe3; production build passed. First actual live harness failed on fresh-thread subscribe: -32601 list_turns unsupported. Fix under way, no live criterion checked. Automated human checklist documented docs/codex-acceptance.md; Alex acceptance remains unperformed.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0 ui_acceptance] Added production-daemon restart/cold resume with tail=2 real backward cursor traversal, image semantics, interrupt and recovery, provider-scoped search, and deterministic approval deny/allow via files wholly inside temporary Git cwd. Live test now fails early on target-session errors, labels RPC errors with method. Root is executing against integrated production bundle; initial real run exposed CLI history compatibility and agents are fixing it. Corrected duplicate commandPalette key and added parsed-manifest regression (3 tests pass). Commit series through d8fb20b; human EDH acceptance still pending.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] C13 real production bundle PASSED: VSAGENT_CODEX_LIVE=1 pnpm --filter @vsagent/daemon exec vitest run test/codex-live.test.ts, codex-cli0.153.3, build92626f9-dirty.1788570006102, 54.9s. Covers streaming, images, interrupt/recovery, deny/allow with filesystem proof, search, restart, paging, cold resume, token accounting. Full regression suite and production build passed. Human Extension Host acceptance remains pending; final elicitation notice fix under review.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] Final UI DOM/extension boundary tests passed; real C13 live acceptance passed. 2026-09-04 requested Alex sign-off via asynchronous question for defaults and docs/codex-acceptance.md checklist; no human completion asserted.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] Final-build live recheck PASSED in 52.0s on 5a2179f-dirty.1788570353741, Codex 0.153.3, after the shutdown-write fix. Both production daemon launches and all streaming/image/interrupt/approval/search/paging/cold-resume/token checks passed. Human sign-off question remains unanswered; AC3 and AC4 intentionally stay open.

session: Codex acceptance-checklist conversation, 2026-09-04 (CLAUDE_CODE_SESSION_ID and CODEX_THREAD_ID unavailable). Alex reviewed docs/codex-acceptance.md and explicitly waived all unannotated manual checks as completion gates. Manual review AC3 is satisfied for this round; this is not a claim that all checks passed. Verified: creation/streaming/follow-up, resume/history, model and permission persistence, Auto/Default, human allow/deny, slash-command refusal, Claude-only settings explanation, tokens without dollars, backward paging. Search portion of the checked paging/search item is explicitly disputed and remains unverified. Open reports: edits render raw fileChange JSON instead of rich diffs; subagents render raw subAgentActivity JSON instead of lanes/status; in-session search is unavailable for both providers. Unannotated interrupt, image, catalog-removal, CLI/account absence, version-skew, and Claude-regression manual checks are deferred and non-gating. Existing automated evidence is retained separately; no fabricated manual pass or new CLI/build provenance. Remaining work is triage/resolution of reported issues, not requesting more manual checklist coverage.

session: Codex acceptance bug-fix conversation 2026-09-04 (session ID environment variables unavailable). Fixed fileChange mapping to multi-file ToolFileView cards with unified hunks, rename targets and original patch fallback; file links resolve relative to the session directory. Mapped subAgentActivity to named, addressable subagent cards using task lifecycle state; Codex opens the child conversation and does not expose Claude sidecar/stop controls. Added Search this session for both providers with scoped host RPC, stale-response protection, errors/partial-result notices, and App backward-page jumps. Found native Codex thread/search lacks message IDs, so scoped Codex search now scans paginated thread items with existing query/snippet primitives and bounded partial reporting. Verification: pnpm -r build passed; pnpm test passed protocol45 + session-view73 + transcript211 + daemon600 + webview815 + extension310 = 2054. Four opt-in live tests skipped. AC4 verified by passing compatible version-skew handshake and visible warning tests; Alex explicitly waived manual skew testing as a gate. All three fixes have mapper/DOM/host or paging interaction coverage, including older-message navigation in real App for both providers. Original manual reports retained in docs with separate automated fix disposition; no new human recheck claimed. Reload Extension Development Host and restart stale daemon to use the rebuilt bundles.

session: Codex fileChange visual-parity follow-up, 2026-09-04 (session ID variables unavailable). Earlier verified code committed as f1b8055, preserving user doc/task edits. Implemented follow-up in isolated worktree; 503fb7a merged with ancestry into main. Shared tool label/argument/files helpers now make a single-file Codex collapsed summary identical to Claude Edit markup, including filename and aggregate diff counts; multi-file summaries enumerate paths and sum hunks. Folded tool groups use Edit and count all distinct files. Six new DOM tests include exact Claude/Codex summary equality for pending/ok/error, multi-file counts, folded leads and unknown-count honesty. All 87 targeted webview tests and TypeScript pass; integrated webview and extension production builds pass. Completed worktree and branch removed after ancestry verification; only temporary dependency symlinks removed, source remains in main history. Empty reasoning rows were outside this explicitly fileChange-scoped follow-up.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-05 00:38
---
session: 01a06efc-c24a-7091-ad1f-6dbda33c35c0 (CODEX_THREAD_ID; CLAUDE_CODE_SESSION_ID unavailable)
starting: ui_acceptance subagent implementing C12 UI capability gating and C13 real CLI acceptance harness in isolated worktree
---

author: @codex
created: 2026-09-05 01:06
---
session: 01a06efc-c24a-7091-ad1f-6dbda33c35c0; implementation and automated checks complete. Awaiting Alex Extension Host checklist and presentation/skew sign-off explicitly required by AC3/AC4; no manual acceptance fabricated.
---

author: @codex
created: 2026-09-05 02:36
---
session: Codex acceptance-checklist conversation, 2026-09-04 (session ID variables unavailable). Recorded Alex manual review and non-gating deferrals. No bug implementation in this review turn; Pending Review now reflects the inline issue reports rather than missing checklist coverage.
---

created: 2026-09-05 02:39
---
session: Codex acceptance bug-fix conversation 2026-09-04 (session ID environment variables unavailable). Starting: fix the three inline reports at Alex request.
---

created: 2026-09-05 04:28
---
session: Codex fileChange visual-parity follow-up, 2026-09-04 (session ID variables unavailable). Starting: fix collapsed edit rows and tool-chain summaries in worktree /private/tmp/vsagent-filechange-summary. Earlier verified code committed as f1b8055; user docs and task edits preserved in main.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
session: Codex acceptance bug-fix conversation 2026-09-04 (session ID environment variables unavailable). Resolved all three inline reports: multi-file diff cards and navigation, named Codex subagent cards/status with child-conversation navigation, and current-session search for both providers with older-message jumps. Full production workspace build and all 2054 standard tests pass; four opt-in live tests skipped. Alex completed his chosen manual review and explicitly waived unannotated checks as completion gates. Version-skew warn-and-continue behavior has passing automated handshake/UI tests. Manual rechecking of these fixes is not claimed.

session: Codex fileChange visual-parity follow-up, 2026-09-04 (session ID variables unavailable). Completed collapsed edit and folded-group presentation parity in 503fb7a, merged to main with ancestry. Verified 87 targeted tests, TypeScript, and rebuilt integrated webview/extension bundles. Reload the Extension Development Host to load the updated summaries.
<!-- SECTION:FINAL_SUMMARY:END -->
