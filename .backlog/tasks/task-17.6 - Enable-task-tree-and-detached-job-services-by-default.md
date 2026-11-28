---
id: TASK-17.6
title: Enable task-tree and detached-job services by default
status: Done
assignee:
  - '@claude'
created_date: '2026-11-28T07:13:08Z'
updated_date: '2026-11-28T13:13:04Z'
labels:
  - m3
  - detached
dependencies: []
parent_task_id: TASK-17
type: feature
ordinal: 290152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The daemon enables recursive task-tree inspection and detached-job services only when VSAGENT_DETACHED_JOBS=1 (packages/daemon/src/server.ts constructor). Users therefore never see the background-work dock or background-agent inspection unless they launch VS Code with that variable. The user decided to remove the gate so both services are on by default. This overrides rollout gate 7 in _memory/knowledgeBase/designs/m3-detached-work.md section 16 (remove the flag after restart, PID identity, retention and version-skew soak tests pass); the user accepted that. Periodic sampling remains separately gated under TASK-17.4 and must stay off.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Task-tree and detached-job services are enabled by default with no environment variable set
- [x] #2 VSAGENT_DETACHED_JOBS=0 disables both services as an emergency opt-out; any other value or absence leaves them enabled
- [x] #3 Periodic sampling is still not advertised or offered
- [x] #4 Daemon tests cover default-on, the opt-out, and the explicit server options; existing tests that set VSAGENT_DETACHED_JOBS=1 still pass
- [x] #5 The workspace build and test suite pass
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
- [x] #3 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #4 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[8397308f-1c2a-42fd-b874-f3d280d2385e] Merged to main as 0dd1b7f (with TASK-17.7 as 649adb9). Post-merge pnpm -r build and pnpm -r test pass on main: protocol 85, session-view 75, transcript 257, webview 1195, daemon 1324 (+5 skipped), extension 748. Docs reconciled on main: m3-detached-work.md status paragraph and rollout gate 7 (marked overridden by user decision; soak tests still outstanding), systemArchitecture.md availability boundary, theTechContext.md env override list now describe default-on with VSAGENT_DETACHED_JOBS=0 opt-out.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-28T07:13:14Z

---

executor: claude
session: 080caeca-3d8b-4b55-a69e-637d9daf2cd9
starting: delegating default-on change to a worktree agent

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Task-tree and detached-job services are now on by default. VSAGENT_DETACHED_JOBS=0 turns both off as an emergency opt-out; any other value, or no value, leaves them on. Explicit server options still override the environment. Periodic sampling stays unadvertised. This overrides rollout gate 7 in m3-detached-work.md by user decision; the restart, PID identity, retention and version-skew soak tests are still outstanding.

Verification: packages/daemon/test/detached-services-default.test.ts (5 tests: default-on with no sampling, other values stay on, opt-out, explicit options in both directions) passes. On main after the merge (0dd1b7f), pnpm -r build and pnpm -r test pass: protocol 85, session-view 75, transcript 257, webview 1195, daemon 1324 (5 skipped), extension 748. Manual testing with the test build exposed the dock bug fixed in TASK-17.7.

Docs: m3-detached-work.md (status paragraph, gate 7), systemArchitecture.md (availability boundary), theTechContext.md (env overrides). Session 8397308f-1c2a-42fd-b874-f3d280d2385e.
<!-- SECTION:FINAL_SUMMARY:END -->
