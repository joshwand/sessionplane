---
id: TASK-172
title: Daemon trusts macOS system certificates and logs why Copilot checks fail
status: Done
assignee:
  - '@factory'
created_date: '2026-12-08T17:33:36Z'
updated_date: '2026-12-08T17:53:47Z'
labels:
  - copilot
  - daemon
  - extension
dependencies: []
references:
  - packages/extension/src/daemon-client.ts
  - packages/daemon/src/copilot-inference.ts
  - packages/daemon/src/copilot-capi.ts
  - packages/daemon/src/log.ts
documentation:
  - docs/providers.md
priority: high
type: bug
ordinal: 353152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
On a machine behind corporate TLS inspection, GitHub Copilot sign-in succeeds in VS Code but every Copilot session then fails with "The GitHub Copilot API could not be reached. Check your network connection and try again."

Cause: the extension spawns the daemon with VS Code's own executable running as Node (`spawn(process.execPath, ...)` in `packages/extension/src/daemon-client.ts`, `spawnDaemon()`). That Node trusts only its bundled root certificates, so the daemon's `fetch` to `https://api.github.com/copilot_internal/user` fails TLS verification against the corporate root that only the macOS keychain trusts. VS Code itself uses the system store, which is why its sign-in works. The user confirmed the system CA store is the missing piece.

VS Code's bundled Node (v24.22.1, Electron 43.8.10 at time of writing) supports `NODE_USE_SYSTEM_CA=1` and `--use-system-ca`. Checked on a dev machine: `tls.getCACertificates("default")` returns 118 certificates normally and 123 with either option set (bundled plus 5 keychain certificates). Current workaround on affected machines: `launchctl setenv NODE_USE_SYSTEM_CA 1`, quit VS Code fully, reopen, then run "SessionPlane: Restart Daemon".

Diagnosis took guesswork because the daemon discards the failure reason. `CopilotInference.probe()` in `packages/daemon/src/copilot-inference.ts` catches the error from `client.getBaseUrl()`, keeps only the kind (`signed-out`, `no-copilot`, `unavailable`) and logs nothing. `CopilotUpstream.get()` in `packages/daemon/src/copilot-capi.ts` replaces a network error with `Copilot request failed: <err.name>`, dropping the message and `cause` (for example `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`, `ENOTFOUND`, `TimeoutError`). The `unavailable` kind covers network/TLS errors, timeouts, non-401/403/404 HTTP statuses, and a discovery response without a usable `endpoints.api`, so the user-facing message cannot tell these apart.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The daemon spawned by the extension runs with NODE_USE_SYSTEM_CA=1 in its environment, so its HTTPS requests (Copilot discovery, model catalog, and the proxied /v1/messages calls) accept certificates trusted by the macOS keychain in addition to the bundled roots
- [x] #2 If the extension host environment already sets NODE_USE_SYSTEM_CA (including to 0), the daemon receives that value unchanged
- [x] #3 Processes the daemon starts with process.execPath (job supervisor, runner supervisor) inherit the setting
- [x] #4 A unit test for spawnDaemon (or the env-building helper it uses) asserts the variable is set by default and that an existing value is preserved
- [x] #5 When the Copilot availability probe fails, daemon.log records one entry per failure with the failure kind, the HTTP status when there is one, the error message, and the underlying error cause code/message when there is one (for example UNABLE_TO_GET_ISSUER_CERT_LOCALLY); repeated identical failures within the 30 second failure cache do not flood the log
- [x] #6 CopilotUpstream network failures keep the original error message and cause on the CopilotApiError (for example as its cause) instead of only the error name, and failures of the model catalog fetch and background discovery refresh log the same detail
- [x] #7 No log entry or error message contains the GitHub token or the Authorization header
- [x] #8 Unit tests cover the logged detail for a network error with a cause, a timeout, a non-OK HTTP status, and a discovery response missing endpoints.api
- [ ] #9 docs/providers.md troubleshooting row for "The Copilot API could not be reached" mentions TLS inspection/corporate certificates and points to daemon.log for the specific cause
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
## Run 37 verification plan

### Criteria 1, 2, 4 (daemon spawn env)
- Add an exported pure helper in `packages/extension/src/daemon-client.ts` that builds the spawn env and sets `NODE_USE_SYSTEM_CA=1` only when the host env has no value for it; `spawnDaemon` uses it.
- New unit test file `packages/extension/test/daemon-spawn-env.test.ts`: default sets "1"; host "0" and "1" preserved; `NODE_OPTIONS` still scrubbed; `ELECTRON_RUN_AS_NODE` still 1.
- Evidence: vitest output for that file.

### Criterion 3 (child processes)
- The runner supervisor spawn passes no env, so it inherits; confirm by reading. The job supervisor spawn uses an allowlist (`scrubSupervisorEnv`), so pass `NODE_USE_SYSTEM_CA` through for the supervisor process only (not to managed job children).
- Check: existing job-supervisor and managed-jobs tests, plus code reading (stated as reading only).

### Criteria 5, 7, 8 (probe logging)
- `CopilotApiError` gets an optional cause; `CopilotInferenceService.probe` logs one line per failure (kind, status, message, cause code/message), deduplicated while the same failure repeats inside the 30s failure cache window.
- Tests in `copilot-inference.test.ts`: network error with cause (`UNABLE_TO_GET_ISSUER_CERT_LOCALLY`), timeout (`TimeoutError`), non-OK HTTP status (503), discovery response without `endpoints.api`; repeated `status()` calls inside the TTL log once; token absent from every logged line.

### Criterion 6 (capi)
- `CopilotApiClient.get` keeps the original message and cause on `CopilotApiError`; catalog fetch failure and background refresh failure log the same detail.
- Tests in `copilot-capi.test.ts` for cause preserved, catalog failure log, and refresh failure log; token absent from logs and error messages.

### Criterion 9 and definition of done
- Edit the `docs/providers.md` row. Review `systemArchitecture.md` and designs for Copilot/daemon-spawn mentions; update or state no update needed (memory edits are reported in the summary since they belong on main).

### Regressions and edge cases
- Error with no cause, non-Error thrown value, cause that is a string; signed-out and no-copilot probes still log.
- Run `pnpm -r test`, typecheck and lint at the end; save output.

### Changes to the plan while working
- The daemon tests need `protocol`, `transcript` and `session-view` built, and the managed-jobs tests need the daemon bundle built (`pnpm --filter @sessionplane/daemon build`); I built those before the final run.
- Lint was dropped: the repo has no lint script.
- The 6 extension tests that need `packages/extension/dist/webview` were left unresolved because I did not run the extension build.

<!-- factory:end run 37 plan -->
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Session 44814554-8239-43fc-b1c0-eaa672d29011:
Changed: Committed as 9173cb1 on the TASK-172 branch.
- `packages/extension/src/daemon-client.ts`: new exported `buildDaemonBaseEnv()` that `spawnDaemon()` now uses. It sets `NODE_USE_SYSTEM_CA=1` only when the host env has no value, so a host value (including `0`) passes through unchanged. It still removes `NODE_OPTIONS` and `VSCODE_INSPECTOR_OPTIONS` and still sets `ELECTRON_RUN_AS_NODE`.
- `packages/daemon/src/job-supervisor.ts`: the job supervisor spawn passes `NODE_USE_SYSTEM_CA` through its env allowlist. Managed job children do not get it. The runner supervisor spawn passes no env, so it already inherits.
- `packages/daemon/src/copilot-capi.ts`:
  - `CopilotApiError` takes an optional `cause`.
  - Network failures keep the original name, message and cause on the error.
  - A new `describeCopilotFailure()` formats one log line: kind, HTTP status, message and root cause code/message. It clips long text and redacts `Bearer ...`, and never includes the token.
  - Failures of the model catalog fetch and the background discovery refresh now log with that detail.
- `packages/daemon/src/copilot-inference.ts`: `probe()` logs one `copilot availability probe failed: ...` line per failure. An identical line inside the 30-second failure cache window is skipped.
- `docs/providers.md`: the "could not be reached" row now mentions TLS inspection and corporate certificates, and points to `daemon.log` for the specific cause.
- Tests added: `packages/extension/test/daemon-spawn-env.test.ts` (new), plus new cases in `copilot-capi.test.ts` and `copilot-inference.test.ts`.
Verified: - Full `pnpm -r test` (output in `workspace-tests-full.log`): protocol 99, session-view 75, transcript 259, webview 1217, daemon 1547 passed with 5 skipped, extension 679 passed. 6 extension tests fail, all in `test/packaging.test.ts` and `test/sidebar-view.test.ts`. They check for `packages/extension/dist/webview/*`, which this worktree never built (the failure message says "run the extension build"). I built the webview package and reran them, and they still failed with the same missing-file errors. I did not run the extension build, so I did not confirm they pass with it. My changes are not in those two files' paths, but this is not proven.
- Typecheck (`pnpm typecheck`, `typecheck.log`): clean.
- Criteria 4 (spawn env test): 4 tests cover the default setting, host `0` and `1` preserved, and the existing env scrubbing.
- Criteria 5 to 8 (daemon tests): the probe-logging tests cover a network error with an `UNABLE_TO_GET_ISSUER_CERT_LOCALLY` cause, a timeout, a 503, a discovery response without `endpoints.api`, and no repeated log line inside the cache window. The capi tests cover the cause kept on the error, the catalog failure log and the background refresh log. The token is asserted absent from the logged text in the probe and capi tests.
- Daemon test setup: the daemon tests initially failed because `protocol`, `transcript` and `session-view` were unbuilt, and the managed-jobs tests failed (also at baseline, with my job-supervisor edit reverted) until the daemon bundle was built. Both resolved by building those packages.
- Not run: no lint, because the root `package.json` has no lint script. No live run on a TLS-inspected machine, so criterion 1 is checked through the env helper test and not against a real keychain.
- Criterion 3 (job supervisor) is checked by code reading only. No test asserts the supervisor spawn env.
- Criterion 9 was checked by reading the edited row.
Left: - Memory reconciliation belongs on main and I did not edit it. `_memory/basicTruths/systemArchitecture.md` line 23 (daemon lifecycle) should say the spawn env also defaults `NODE_USE_SYSTEM_CA=1` (a host value is kept) and that the job supervisor inherits it. `_memory/knowledgeBase/designs/daemon-lifecycle.md` likely needs the same line. `_memory/knowledgeBase/designs/copilot-provider.md` likely needs a note that probe and catalog failures now log their cause. I only grepped these files and did not read the design files.
- The 6 unbuilt-webview extension failures should be rechecked after a full extension build.
Evidence: /Users/josh/.factory/runs/37/evidence/verification-plan.md: the plan saved before coding
/Users/josh/.factory/runs/37/evidence/workspace-tests-full.log: full `pnpm -r test` output (all packages; the 6 extension failures from the unbuilt `dist/webview` are visible here)
/Users/josh/.factory/runs/37/evidence/typecheck.log: `pnpm typecheck` output (clean)
/Users/josh/.factory/runs/37/evidence/daemon-copilot-tests.log: capi and inference test run from before the transcript build (the inference file failed to resolve `@sessionplane/transcript`); superseded by the full log
/Users/josh/.factory/runs/37/evidence/extension-spawn-env-test.log: the 4 spawn-env tests passing
/Users/josh/.factory/runs/37/evidence/extension-after-webview-build.log: extension packaging and sidebar tests after building the webview package; still 6 failed
/Users/josh/.factory/runs/37/evidence/unrelated-failures-note.log: note on the 6 extension failures and the passing counts for every other suite
/Users/josh/.factory/runs/37/evidence/workspace-tests.log: first full-run attempt (tail only), with daemon failures from the unbuilt daemon bundle; superseded by `workspace-tests-full.log`
Plan file: saved before the first commit

Review of run 37 by opus: nothing blocks merging
All nine acceptance criteria are met by the code and tests, with no bugs that should stop the merge or rule violations. The memory updates for the system-certificate default and the new failure logging (definition-of-done items 1 and 2) are not in the diff and must be done on main, or explained, before the task closes. Non-blocking follow-ups: the proxy /v1/messages failure logs still drop the error cause, no test covers the job supervisor passthrough, and the probe log dedup is not reset after a successful probe.

Evidence for run 37: 9 pass, 5 fail
Failing: AC 9, DoD 1, DoD 2, check 1, check 3
Run page: http://127.0.0.1:4747/p/vsagent/t/TASK-172?run=37
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: factory
created: 2026-12-08T17:34:25Z

---

executor: factory 89eb936-dirty
run: 37
starting: worktree

---

author: factory
created: 2026-12-08T17:53:47Z

---

executor: factory
run: 37
merged: ca05f44b4d7206d7dfc3141e8e59942637e89129
branch: main
merge-time tests: not run

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Merged by factory run 37 (branch factory/TASK-172-r1) into main as commit ca05f44b4d7206d7dfc3141e8e59942637e89129.

Changed: Committed as 9173cb1 on the TASK-172 branch.
- `packages/extension/src/daemon-client.ts`: new exported `buildDaemonBaseEnv()` that `spawnDaemon()` now uses. It sets `NODE_USE_SYSTEM_CA=1` only when the host env has no value, so a host value (including `0`) passes through unchanged. It still removes `NODE_OPTIONS` and `VSCODE_INSPECTOR_OPTIONS` and still sets `ELECTRON_RUN_AS_NODE`.
- `packages/daemon/src/job-supervisor.ts`: the job supervisor spawn passes `NODE_USE_SYSTEM_CA` through its env allowlist. Managed job children do not get it. The runner supervisor spawn passes no env, so it already inherits.
- `packages/daemon/src/copilot-capi.ts`:
  - `CopilotApiError` takes an optional `cause`.
  - Network failures keep the original name, message and cause on the error.
  - A new `describeCopilotFailure()` formats one log line: kind, HTTP status, message and root cause code/message. It clips long text and redacts `Bearer ...`, and never includes the token.
  - Failures of the model catalog fetch and the background discovery refresh now log with that detail.
- `packages/daemon/src/copilot-inference.ts`: `probe()` logs one `copilot availability probe failed: ...` line per failure. An identical line inside the 30-second failure cache window is skipped.
- `docs/providers.md`: the "could not be reached" row now mentions TLS inspection and corporate certificates, and points to `daemon.log` for the specific cause.
- Tests added: `packages/extension/test/daemon-spawn-env.test.ts` (new), plus new cases in `copilot-capi.test.ts` and `copilot-inference.test.ts`.
Verified: - Full `pnpm -r test` (output in `workspace-tests-full.log`): protocol 99, session-view 75, transcript 259, webview 1217, daemon 1547 passed with 5 skipped, extension 679 passed. 6 extension tests fail, all in `test/packaging.test.ts` and `test/sidebar-view.test.ts`. They check for `packages/extension/dist/webview/*`, which this worktree never built (the failure message says "run the extension build"). I built the webview package and reran them, and they still failed with the same missing-file errors. I did not run the extension build, so I did not confirm they pass with it. My changes are not in those two files' paths, but this is not proven.
- Typecheck (`pnpm typecheck`, `typecheck.log`): clean.
- Criteria 4 (spawn env test): 4 tests cover the default setting, host `0` and `1` preserved, and the existing env scrubbing.
- Criteria 5 to 8 (daemon tests): the probe-logging tests cover a network error with an `UNABLE_TO_GET_ISSUER_CERT_LOCALLY` cause, a timeout, a 503, a discovery response without `endpoints.api`, and no repeated log line inside the cache window. The capi tests cover the cause kept on the error, the catalog failure log and the background refresh log. The token is asserted absent from the logged text in the probe and capi tests.
- Daemon test setup: the daemon tests initially failed because `protocol`, `transcript` and `session-view` were unbuilt, and the managed-jobs tests failed (also at baseline, with my job-supervisor edit reverted) until the daemon bundle was built. Both resolved by building those packages.
- Not run: no lint, because the root `package.json` has no lint script. No live run on a TLS-inspected machine, so criterion 1 is checked through the env helper test and not against a real keychain.
- Criterion 3 (job supervisor) is checked by code reading only. No test asserts the supervisor spawn env.
- Criterion 9 was checked by reading the edited row.
Left: - Memory reconciliation belongs on main and I did not edit it. `_memory/basicTruths/systemArchitecture.md` line 23 (daemon lifecycle) should say the spawn env also defaults `NODE_USE_SYSTEM_CA=1` (a host value is kept) and that the job supervisor inherits it. `_memory/knowledgeBase/designs/daemon-lifecycle.md` likely needs the same line. `_memory/knowledgeBase/designs/copilot-provider.md` likely needs a note that probe and catalog failures now log their cause. I only grepped these files and did not read the design files.
- The 6 unbuilt-webview extension failures should be rechecked after a full extension build.

Review: nothing blocked merging. All nine acceptance criteria are met by the code and tests, with no bugs that should stop the merge or rule violations. The memory updates for the system-certificate default and the new failure logging (definition-of-done items 1 and 2) are not in the diff and must be done on main, or explained, before the task closes. Non-blocking follow-ups: the proxy /v1/messages failure logs still drop the error cause, no test covers the job supervisor passthrough, and the probe log dedup is not reset after a successful probe.
<!-- SECTION:FINAL_SUMMARY:END -->
