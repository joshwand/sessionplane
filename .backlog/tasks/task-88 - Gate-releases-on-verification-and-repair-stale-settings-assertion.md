---
id: TASK-88
title: Gate releases on verification and repair stale settings assertion
status: Done
assignee:
  - '@codex'
created_date: '2026-09-21 18:02'
updated_date: '2026-09-21 22:57'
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
- [x] #5 Fallback RPC tests wait for actual switch completion rather than a machine-dependent event-loop iteration limit.
- [x] #6 Built lifecycle tests allow multiple production polling intervals and prove delayed child exit is observed through public RPCs.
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

6. Replace fallback test loop-count synchronization with completion-based waiting and regress delayed completion; verify full checks.

7. Split the combined output-budget capacity/name/serialized-size integration test and set explicit disk-work deadlines for the heavy cases; retain durable writes and all assertions.

8. Apply consistent explicit integration deadlines to bulk durable-write capacity/retention fixtures; preserve ordinary unit-test and production deadlines.

9. Fix lifecycle test waits whose implicit1s deadline matches the production managed-job polling interval; audit neighboring waits and add delayed-exit regression.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[delegated settings-test; parent session 01a0c51e-f881-7cb2-9f0a-23b1268e8931; child session unavailable] Fixing stale SettingsPanel expectation in isolated branch /private/tmp/vsagent-settings-test.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931] Integrated 3190fa9 and d6ef59e preserving worktree ancestry. Parent verification: typecheck and build passed; webview 887, protocol 49, session-view 73, transcript 213, extension 408 tests passed. Initial full run had 11 daemon failures under parallel load; single-worker daemon rerun passed 983 with 5 skipped and one timeout; remaining job-output-budget file passed all 9 tests in isolation at unchanged timeout. No daemon code changed. Four release regression cases execute the actual script in isolated repositories and local remotes. Updated README and _memory/basicTruths/theTechContext.md; reviewed systemArchitecture.md and designs, no component contracts or architecture changed.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931; child /root/daemon_test_reliability; thread 01a0c54c-35e1-75e3-ad18-38c8855f2fa0] Investigating daemon Vitest scheduling in isolated worktree /private/tmp/vsagent-daemon-test-reliability; durable fsync and capacity assertions remain in scope.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931] Reproduced ordinary pnpm test failure: daemon 12 failed, 972 passed, 5 skipped across 92 files; observed 11 daemon workers alongside webview. Failures predominantly durable write timeouts, supervisor request timeout, and cleanup after timed-out writes. Full baseline log /private/tmp/vsagent-release-repro.log. Bounded concurrency implementation delegated; release gate remains mandatory.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931; child /root/daemon_test_reliability; thread 01a0c54c-35e1-75e3-ad18-38c8855f2fa0] Added daemon-local Vitest minWorkers/maxWorkers=1. Default host-wide worker scheduling produced 12 failures across durable capacity, supervisor, and built-daemon files; two workers still failed supervisor descriptor/start cases. Focused output-budget suite passed 9/9 in 2.34s. A single-worker full suite passed registry capacity, delivery receipt capacity, and all built-daemon lifecycle cases before the executor output channel closed without a final summary; parent will run the ordinary full workspace command after integration. No production behavior or durable documentation contract changed; architecture/design updates are not needed.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931] Integrated 054ce7c: daemon Vitest minWorkers/maxWorkers=1. Parent ran pnpm typecheck, pnpm build, and ordinary pnpm test in one successful sequence with no test retries or timeout overrides. All 2614 tests passed: protocol49, session-view73, transcript213, webview887, daemon984 (5 existing live tests skipped), extension408. Previous failures reproduced with CPU-scaled workers; two-worker agent experiment still had supervisor failures. Production durability, test assertions, test count, and existing timeouts unchanged. Updated _memory/basicTruths/theTechContext.md with daemon worker constraint; reviewed systemArchitecture.md and component designs, no runtime architecture or interface change.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931; child /root/fallback_test_completion; thread unavailable] Implementing test-only switch-completion synchronization in /private/tmp/vsagent-fallback-test-completion. Scope: replace the 1000-setImmediate polling helper with the daemon’s existing completion waiter and add a delayed-start regression; production code unchanged.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931] Read GitHub v0.3.1 run35655116209: exactly2 failures in provider-fallback-rpc via waitForSwitchToSettle; second-hop test failed in63ms. Helper burns1000 setImmediate callbacks despite quota switch awaiting durable profile-store writes and async attach. Existing private waitForQuotaSwitch resolves in the same finally that clears guard after replay/queued sends; delegated helper replacement and deterministic held-gate regression.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931; child /root/fallback_test_completion; thread unavailable] Committed 9fc0c4e in /private/tmp/vsagent-fallback-test-completion. The whitebox helper now calls server.waitForQuotaSwitch, whose finally resolves after replay and queued sends. Extended the existing gated queued-send regression through 1,001 setImmediate turns: restored old helper failed 1/29 with “quota switch … never settled”; fixed helper passed 29/29 (focused run, process exited). Test-only change; reviewed systemArchitecture and no architecture/design update is needed.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931] Reviewed and merged 9fc0c4e preserving newer main task87 documentation. Deterministic held-gate regression fails old helper (1failed/28passed) and passes completion waiter (29/29). Parent typecheck/build passed. Initial full run started before merge and was deliberately stopped; definitive integrated run now active. Updated tech-context defect guidance; production fallback lifecycle and architecture unchanged.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931] Integrated full run: fallback29 passed; daemon983 passed/5skipped with sole failure known output-budget combined capacity test at5030ms. The one-worker setting reduces contention but does not guarantee hundreds of durable writes fit5s. Delegated splitting its independent invariants and explicit per-case integration deadlines; no blanket suite timeout or retries.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931; child /root/fallback_test_completion; thread unavailable] Committed adeea29 in /private/tmp/vsagent-fallback-test-completion. Split the combined zero-byte capacity, inherited lookup-name, and multibyte serialized-size checks into independent tests. Retained every assertion and durable write path; added explicit 15s integration bounds only to fsync-backed capacity/size tests, with rationale. Focused job-output-budget suite passed 11/11 in 4.79s (process exited). Test-only change; no architecture/design update needed.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931] After output-budget split, another loaded local run exposed registry32-record retirement sweeps hitting5s/10s and receipt128 sweep near5s. Applying a consistent per-test bulk-durability deadline rather than retrying or changing production deadlines; fallback completion tests continue passing.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931; child /root/fallback_test_completion; thread unavailable] Committed 1f0a6ff in /private/tmp/vsagent-fallback-test-completion. Added explicit 30s bounds only to named bulk durable-write sweeps: two 32-record JobRegistry retirement cases, 128 receipt-pair capacity, retained-gap/restart output fixtures, retained-gap tail, and sample retained-gap/dense-log fixtures. Local comments explain fsync-backed scope. Focused cases passed: registry 8.723s/5.378s, receipts 8.088s, output-store 1.849s; remaining four output/sample cases passed 4/4 in 5.78s. Test-only change; no architecture/design update needed.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931] Integrated401fdcd (output-budget split) and47eb1c3 (8 bulk durable fixtures with30s bounds). Review corrected initial deadline placements to the exact disk-heavy tests; no ordinary unit cases changed. Focused evidence confirms valid work exceeds original deadlines under load: registry8.723s/5.378s; receipts8.088s. All8 bulk cases passed. Final full integrated run active; no retries configured.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931; child /root/fallback_test_completion; thread unavailable] Committed 1566fa3 in /private/tmp/vsagent-registry-capacity-deadline. Added the same explicit 30s integration bound, with durable-record rationale, to the remaining 32-creator retained-job capacity sweep after final-run evidence showed the default 5s deadline expired at 5.035s. Diff/syntax sanity passed; parent will run focused/full verification. Test-only change; no architecture/design update needed.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931] A busy orphan ticking fixture from the interrupted pre-merge run was found (supervisor3841/child3866), confirmed against temporary job.json/supervisor.json fake-thread records, then stopped. Initial broad cleanup was rejected by auto-review; the narrower actions were approved after identity evidence. No user services touched. Added remaining32-create registry sweep30s bound (1566fa3). Latest run before cleanup had3timing failures; fresh typecheck/build/full tests now running after cleanup.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931] Final parent verification completed successfully after fixture cleanup and integration: pnpm typecheck, pnpm build, ordinary pnpm test. 2622passed/5existing live skips: protocol49, session-view73, transcript213, webview890, daemon988, extension409. Count increased from output-budget split (+2) and concurrently integrated TASK-87 coverage (+6); no tests removed. Fallback29 passed, including deterministic old-helper failure regression. TechContext documents completion-signal waits and per-case bulk-durability deadlines; systemArchitecture/component designs need no change because these are test-only changes. Failed v0.3.1 tag remains unchanged; no release published.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931; child /root/lifecycle_poll_waits] Auditing built daemon lifecycle polling waits in isolated worktree /private/tmp/vsagent-lifecycle-poll-waits; will add a public-RPC delayed-child-exit regression and retain production deadlines.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931] Verified v0.3.2 sole failure at built-job-lifecycle175. Installed Vitest2.1.9 vi.waitFor defaults1000ms; ManagedJobs initializes poll timer at1000ms and applies state after supervisor request and durable lifecycle write. Existing eventual10s constant unused on failing and neighboring waits. Delegated consistent explicit waits and deterministic child exit delay exceeding1s.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931; child /root/lifecycle_poll_waits] Committed 1974530 in /private/tmp/vsagent-lifecycle-poll-waits. All 30 public-RPC process/poll/session vi.waitFor calls now share explicit eventual={timeout:10000,interval:100}; production deadlines and assertions unchanged. Delayed-exit public-RPC regression holds child exit 1250ms after release detection: old implicit1s line175 failed 1/5 (running); fixed file passed5/5 in15.17s and test process exited. Architecture/design documentation needs no worktree update: test-only timing boundary; main TechContext rationale was updated by parent.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931] Reviewed and integratede4bc04e. Agent old-wait regression failed exactly175 with1failed/4passed; fixed all30 condition waits use eventual10s/100ms. Parent independently ran built-job-lifecycle5/5passed in15.46s, clean exit. Fullchecks initially blocked by concurrentTASK87 UI/backend contract mismatch; backend47ecf81 has now merged, so rerunning fullchecks against completed integration. TechContext updated; no runtime architecture changes.

[01a0c51e-f881-7cb2-9f0a-23b1268e8931] Final parent sequence passed after concurrent TASK87 integration: pnpm typecheck, pnpm build, ordinary pnpm test. 2628passed/5existing live skips: protocol49,session-view73,transcript213,webview892,daemon991,extension410. Built lifecycle5/5passed including delayed-exit regression; no tests removed, increased counts come from concurrent rename coverage. Reviewed runtime architecture and detached-job design; test-only change does not change their contracts. TechContext records wait-versus-poll constraint. v0.3.2 unchanged; no release published.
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

created: 2026-09-21 21:10
---
executor: codex
session: 01a0c51e-f881-7cb2-9f0a-23b1268e8931
reopened: v0.3.1 GitHub run35655116209 failed two provider-fallback tests via the shared 1000-setImmediate wait helper; all other daemon tests passed.
---

created: 2026-09-21 21:48
---
executor: codex
session: 01a0c51e-f881-7cb2-9f0a-23b1268e8931
reopened: v0.3.2 run35658564115 has sole built-job-lifecycle failure at175; jobs state remains running at implicit1s wait deadline, while production polls every1s.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0c51e-f881-7cb2-9f0a-23b1268e8931] Release commands verify before tagging. Fixed settings assertion, fallback completion waiting, daemon integration scheduling/durable test deadlines, and built lifecycle waits. Latest v0.3.2 failure reproduced at exact assertion with delayed child exit; all30 built lifecycle waits now allow10s across production1s polling. Old wait fails, fixed5-test file passes; final parent typecheck/build/full suite passed2628tests with5existing live skips. README/TechContext reconciled; production lifecycle behavior unchanged. No release published.
<!-- SECTION:FINAL_SUMMARY:END -->
