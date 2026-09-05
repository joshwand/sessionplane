---
id: TASK-18.3
title: C5-C11 Codex session features
status: Done
assignee:
  - '@codex'
created_date: '2026-08-24 06:07'
updated_date: '2026-09-05 01:42'
labels:
  - codex
  - parity
  - features
dependencies:
  - TASK-18.2
parent_task_id: TASK-18
type: feature
ordinal: 33000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Add attachments, approval and sandbox mapping, token accounting, backward paging, search, subagent lanes, and removal events after the core turn loop.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Attachments participate in Codex turns
- [x] #2 Approval and sandbox behavior map safely to shared UI concepts
- [x] #3 Token accounting, paging, and search work on Codex sessions
- [x] #4 Subagent lanes and removal events remain consistent under live updates
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Read parity design and existing feature paths. 2. Implement feature helpers with coordinated turn-loop and protocol integration. 3. Verify attachments, policies, tokens, paging, search and subagent/removal behavior. 4. Commit scoped changes and leave integrated acceptance verification to parent.

5. Correct Auto permission mapping with native Codex automatic review; verify fresh/resumed sessions and switching back to manual review, including production live behavior.

UI follow-up: describe native Codex automatic approval review, preserve workspace sandbox wording, verify rendered mode selection and audit error propagation.

6. Exclude turns from runner resume, retain paginated history, render provider notices as readable messages and verify resume behavior.

Render recognized Codex warning/error/deprecation/config notices as human-readable system messages and verify through feed mapping tests.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a06efc-c24a-7091-ad1f-6dbda33c35c0] session_features: implemented Codex image/native-reference input conversion, conservative permission matrix, complete token total/last breakdown, descending opaque paging, provider-grouped search with partial warning, profile-list RPC, explicit settings applicability, and pool removal lifecycle. Feature helpers and public RPC integration tests pass; TypeScript passes against foundation and turn-loop feed integration. No token-usage query exists in generated CLI schema; resume notifications are the authoritative hydration path. Commit 5d7d2c2 plus followup pending; full integrated acceptance remains with parent.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] session_features verified followups 25f75fb/8638e39/24958ae: public paging cursor envelope, profile/settings/search RPC routes, document rejection, actual WebSocket session.removed notification after epoch retirement, disabled Codex catalog performs zero provider requests and enabled failure returns visible partial warning. All 9 scoped tests pass. Parent integrating commits; task remains In Progress pending complete integrated acceptance.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] Integrated feature commits through 04d95aa. Full monorepo build/regression suite passed (572 daemon tests before final followups). Real CLI read-only calls verified thread/items/list descending with earlier cursor, thread/search, permissionProfile/list. Review ongoing for child-lane removal and metadata read behavior.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] session_features integrated review: found child lanes ignored archive/delete because parent thread filter ran first; now removes tracked child IDs before parent scope check with regression. Catalog find now requests metadata only, avoiding unnecessary history hydration. 33 runner/catalog tests and TypeScript pass. Hydration race ordering issue sent to turn_loop owner for focused fix; startup token isolation already fixed in integrated main.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] session_features reconnect review: pool now retains read feed leases across transport replacement, lazily reconnects existing read leases, retires failed runner ownership/listeners, and ignores late old-process events/approval responses. Existing feed receives resumed-runner notifications after crash; credential-isolated runner remains untouched. Five pool tests and daemon TypeScript pass.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] Complete real production-daemon live acceptance passed on build 92626f9-dirty.1788570006102 using codex-cli 0.153.3 (54.9s): two text turns, red PNG image recognition, interrupt/recovery, untrusted Python approvals denied then allowed with filesystem proof, provider-scoped search, daemon restart, real backwards cursors, cold resume, full token usage and no dollars. Subagent/lifecycle behavior verified by runner/pool/RPC tests. Full integrated regression suite passed: protocol45, session-view73, transcript211, daemon580, extension307; webview suite also passed.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] session_features final regression investigation: full-suite ENOTEMPTY traced to fire-and-forget profile fallback writes surviving DaemonServer.close. Serialized immutable map snapshots and drain after shutdown; deterministic gated-write test proves close remains pending until both ordered saves complete and no directory recreation afterward. 30 fallback RPC/drain tests and TypeScript pass. Scoped teardown correction only, no fallback policy changes.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] Final normal parallel regression suite now passes: 2014 tests. Profile-history shutdown write race corrected and verified with deterministic delayed-write test; no outstanding automated verification failures.

[01a06f00-8ab8-7663-9b3b-348cb79b6f45 ui_acceptance] Updated Codex Auto description to native automatic approval review while retaining workspace sandbox. Audited UI and extension: raw auto value reaches sessions.setPermissionMode unchanged; errors were visible but optimistic selection remained stale. Added permissionModeFailed bridge response and rollback to latest confirmed mode, preserving newer pending choices on older refusals. Verified 28 webview tests, 5 host permission tests, and protocol/session-view/transcript/extension plus webview TypeScript checks. Added EDH Auto-to-Default review check.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] Corrected Auto regression in a11de72 and UI rollback in 2a7e94a. Auto now uses on-request + auto_review with workspace-write; untrusted + auto_review was tested and still emitted human prompts, so rejected. Fresh/resume/turn startup and serialized live reviewer updates are covered; mode rejection preserves confirmed mode and pending approvals remain explicit. 40 focused backend tests and real production Codex0.153.3 Auto -> Default (human allow) -> Auto filesystem proof passed (32s). Full build passed; full regression uncovered existing F7 setup timing assumption, being made deterministic in a separate worktree.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] session_features final full-suite F7 investigation: failure occurred in setup before teardown assertion; 50 setImmediate polls elapsed before real persistence/session lookup completed under parallel load. Replaced polling with explicit oldRunner.stop-entry handshake, preserving hung-stop fake timeout and teardown assertions. Test-only fix, no production behavior change. All 29 provider-fallback RPC tests pass; parent rerunning full suite.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] Final integrated build and all 2025 regression tests pass. Deterministic F7 teardown synchronization integrated as bad87ee. Actual Codex Auto/Default/Auto acceptance passed separately; four opt-in tests remain skipped in standard suite. Built extension includes the updated daemon. Existing Extension Host must reload and accept stale-daemon Restart to use the new bundle; already pending approvals retain their original reviewer.

[01a06f00-8ab8-7663-9b3b-348cb79b6f45 ui_acceptance] Readable notice fix: recognized Codex warning/error/deprecation/config notices map to readable system headings and message/details text; nested errors and summary fields supported. Feed preserves details and malformed diagnostic payloads rather than discarding them; other-thread errors remain scoped out. Focused mapper/feed suites pass (40 tests), protocol/transcript/daemon TypeScript passes. Isolated worktree /tmp/vsagent-readable-notices; parent independently fixes deprecated thread/resume flag.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] Fixed deprecated runner resume via excludeTurns:true (629eef5); paginated feed remains authoritative for history. Added resume wire assertion and real cold-resume no-deprecation assertions. Notice rendering fix e0b076b preserves diagnostics as readable system messages instead of JSON. 46 runner/feed tests and 40 mapper/feed tests passed in worktrees; integrated build passes. Production live cold-resume verification in progress.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] Final validation passed: full workspace build, 595 daemon regression tests, and actual production Codex0.153.3 streaming/image/interrupt/approval/history/restart/cold-resume acceptance. Explicit assertions prove no full-history hydration deprecation in resume notifications or resulting history while earlier paginated content remains available.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-05 00:38
---
session: 01a06efc-c24a-7091-ad1f-6dbda33c35c0; subagent session_features starting session feature helpers and integration; Claude session variable absent.
---

author: @codex
created: 2026-09-05 01:16
---
session: 01a06efc-c24a-7091-ad1f-6dbda33c35c0; reopening: user reports Codex ignores UI Auto permissions. Current adapter maps Auto to untrusted human prompts; investigate native automatic review and mode switching.
---

created: 2026-09-05 01:17
---
session: 01a06f00-8ab8-7663-9b3b-348cb79b6f45; ui_acceptance subagent starting Auto UI wording/regression and permission-mode message-path audit in isolated worktree; CLAUDE_CODE_SESSION_ID unavailable
---

created: 2026-09-05 01:39
---
session: 01a06efc-c24a-7091-ad1f-6dbda33c35c0; starting: fix deprecated full-history resume exposed during mode switching; retain paginated feed and readable notices.
---

created: 2026-09-05 01:39
---
session: 01a06f00-8ab8-7663-9b3b-348cb79b6f45; ui_acceptance subagent investigating readable Codex notices in isolated worktree; preserving warnings/errors while parent fixes deprecated resume call
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a06efc-c24a-7091-ad1f-6dbda33c35c0] Completed Codex session features and follow-up fixes for native Auto approval review and deprecated resume hydration. Resume uses excludeTurns:true with existing paginated history; recognized provider diagnostics render readable system text. Full build and 595 daemon tests pass; real production cold resume preserves history without the reported deprecation notice. Earlier full regression2025 and real Auto/Default/Auto verification recorded in notes. Separate human Extension Host acceptance remains TASK-18.4.
<!-- SECTION:FINAL_SUMMARY:END -->
