---
id: TASK-88
title: Gate releases on verification and repair stale settings assertion
status: Done
assignee:
  - '@codex'
created_date: '2026-09-21 18:02'
updated_date: '2026-09-21 18:57'
labels: []
dependencies: []
type: bug
ordinal: 184152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The v0.3.0 workflow failed on an outdated settings message assertion. Local release commands must reject failing checks before changing versions or pushing tags.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Settings inapplicability test matches the current component contract and passes.
- [x] #2 Release commands run typecheck, build, and tests before version commits or tags; failures prevent release side effects.
- [x] #3 Regression coverage proves release checks stop failed releases and preserve successful ordering.
- [x] #4 The ordinary pnpm test command passes in a single run without retry-based acceptance or disabling tests.
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Correct settings assertion in isolated worktree. 2. Add release verification and regression coverage in separate worktree. 3. Review, run build and full tests, merge, reconcile documentation.

4. Diagnose and stabilize daemon integration test scheduling and synchronization; validate the ordinary full release checks in one run.

5. Bound daemon Vitest file concurrency for fsync-heavy integration coverage, then verify the daemon package under its normal script.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[delegated settings-test; parent session 01a0c51e-f881-7cb2-9f0a-23b1268e8931; child session unavailable] Fixing stale SettingsPanel expectation in isolated branch /private/tmp/vsagent-settings-test.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931] Integrated de154b5 and f217352 preserving worktree ancestry. Parent verification: typecheck and build passed; webview 887, protocol 49, session-view 73, transcript 213, extension 408 tests passed. Initial full run had 11 daemon failures under parallel load; single-worker daemon rerun passed 983 with 5 skipped and one timeout; remaining job-output-budget file passed all 9 tests in isolation at unchanged timeout. No daemon code changed. Four release regression cases execute the actual script in isolated repositories and local remotes. Updated README and _memory/basicTruths/theTechContext.md; reviewed systemArchitecture.md and designs, no component contracts or architecture changed.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931; child /root/daemon_test_reliability; thread 01a0c54c-35e1-75e3-ad18-38c8855f2fa0] Investigating daemon Vitest scheduling in isolated worktree /private/tmp/vsagent-daemon-test-reliability; durable fsync and capacity assertions remain in scope.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931] Reproduced ordinary pnpm test failure: daemon 12 failed, 972 passed, 5 skipped across 92 files; observed 11 daemon workers alongside webview. Failures predominantly durable write timeouts, supervisor request timeout, and cleanup after timed-out writes. Full baseline log /private/tmp/vsagent-release-repro.log. Bounded concurrency implementation delegated; release gate remains mandatory.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931; child /root/daemon_test_reliability; thread 01a0c54c-35e1-75e3-ad18-38c8855f2fa0] Added daemon-local Vitest minWorkers/maxWorkers=1. Default host-wide worker scheduling produced 12 failures across durable capacity, supervisor, and built-daemon files; two workers still failed supervisor descriptor/start cases. Focused output-budget suite passed 9/9 in 2.34s. A single-worker full suite passed registry capacity, delivery receipt capacity, and all built-daemon lifecycle cases before the executor output channel closed without a final summary; parent will run the ordinary full workspace command after integration. No production behavior or durable documentation contract changed; architecture/design updates are not needed.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931] Integrated 4799cba: daemon Vitest minWorkers/maxWorkers=1. Parent ran pnpm typecheck, pnpm build, and ordinary pnpm test in one successful sequence with no test retries or timeout overrides. All 2614 tests passed: protocol49, session-view73, transcript213, webview887, daemon984 (5 existing live tests skipped), extension408. Previous failures reproduced with CPU-scaled workers; two-worker agent experiment still had supervisor failures. Production durability, test assertions, test count, and existing timeouts unchanged. Updated _memory/basicTruths/theTechContext.md with daemon worker constraint; reviewed systemArchitecture.md and component designs, no runtime architecture or interface change.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-21 18:02
---
executor: codex
session: 01a0c51e-f881-7cb2-9f0a-23b1268e8931
starting: delegated stale assertion and release verification gate in isolated worktrees.
---

created: 2026-09-21 18:48
---
executor: codex
session: 01a0c51e-f881-7cb2-9f0a-23b1268e8931
reopened: user release attempt still fails in daemon tests. Passing isolated reruns did not establish a working release path.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0c51e-f881-7cb2-9f0a-23b1268e8931] Fixed stale settings assertion, added mandatory pre-tag typecheck/build/test gate with regression coverage, and bounded daemon integration tests to one worker to prevent durable-write/subprocess contention. Parent verified the complete ordinary release checks in one successful run: typecheck/build and 2614 tests passed,5 existing live tests skipped. No release published.
<!-- SECTION:FINAL_SUMMARY:END -->
