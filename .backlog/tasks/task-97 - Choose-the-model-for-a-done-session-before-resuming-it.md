---
id: TASK-97
title: Choose the model for a done session before resuming it
status: Done
assignee:
  - '@claude'
created_date: '2026-09-28 17:40'
updated_date: '2026-11-21 09:37'
labels: []
dependencies: []
type: bug
ordinal: 205152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The composer model picker is disabled for a session with no live process (status done) because daemon models.list only asked live runners and returned an empty list, e.g. after a daemon restart; it also consulted runners of any provider. Users must be able to pick the model a done session resumes with. Decisions (user, 2026-09-28): when no model list is known for a provider, the daemon fetches one at startup with a short-lived process and saves it; picking a model on a done session is stored and applied on the next send (passed to sessions.resume), rather than resuming the session immediately.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 models.list returns only the session provider's models and never crosses providers
- [x] #2 A done session's model picker lists its provider's models after a daemon restart without starting that session
- [x] #3 When no list is saved for a provider, the daemon fetches and saves one at startup using a short-lived process
- [x] #4 Picking a model on a done session does not start a process; the next send resumes the session on the picked model
- [x] #5 Tests cover each of the above
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[c8ace180-6846-4cd7-a0b8-fdae01380553] Review of merged 242ee42 (per-provider model list cache): (1) defect: cache is keyed by provider only, so a live profiled Claude runner's custom catalog can be cached and persisted as the shared claude list and served to unprofiled sessions; key by provider plus profile id, or exclude runners whose profile differs. (2) risk: when findSessionAnywhere misses (possibly right after sessions.fork) provider defaults to claude while the session's own runner is still used regardless of provider, so Codex models could be cached as claude. (3) risk: listModels calls findSessionAnywhere for every live runner on each models.list, which for Codex issues a live thread/read; store provider (and profile) with the runner at attach instead. (4) risk: model-list-store writes non-atomically (same as profile-fallback-store); use temp file plus rename. Tests cover none of these. Fix after the apply-on-send increment merges (same file).

[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05] Implemented AC #4 only, in worktree task-97-model-on-send (branch task-97-model-on-send), commits 899ae5c and 3b9576f.

protocol/src/rpc.ts: sessions.resume params gained optional `model`.
daemon/src/server.ts resume(): passes params.model into resolveRequestedProfile (so a profiled resume's resolved.primaryModel reflects the pick) and sets start.model = params.model only when explicitly given -- NOT defaulted from resolvedProfile.primaryModel, which would silently override a plain resume's recorded model with the profile's own default (caught by a real regression in profile-rpc.test.ts, fixed before commit 3b9576f).
extension/src/chat-panel.ts: setModel on a session not in this.resumed now stores the pick in a new pendingModels map instead of calling ensureResumed; ensureResumed reads and clears it into the resume call. routeSessionUpdate and the subscribe() snapshot override session.model with the pending pick so the composer picker (which holds its own optimistic local state already) does not revert when an unrelated session.updated arrives before the next resume.

Tests: daemon/test/runner-rpc.test.ts new case "sessions.resume with a model starts the runner on that model" (fresh MODEL_PICK_SESSION fixture, appended at end of shared-server describe block to avoid disturbing modelRunner aliasing other tests rely on). extension/test/chat-panel-model-pick.test.ts (4 new cases: no daemon call and no resume on pick; pick carried into next resume+send; cleared after one use; already-resumed session still calls setModel directly).

Verified: daemon full suite 1076 passed/5 skipped (pre-existing, no regressions). extension full suite 416 passed, 6 failed -- all 6 pre-existing (webview dist not built in this worktree, unrelated to this change; confirmed via git stash before/after). protocol, daemon, transcript, session-view, extension all tsc-build clean.

Not done / out of scope: AC #1-3, #5 (models.list provider scoping, daemon-restart catalog listing, startup catalog fetch) belong to other TASK-97 pieces per the brief and were not touched. No catalog/validity check was added for the picked model on resume: create() and setModel already apply an unvalidated model straight through today, so resume mirrors that rather than inventing new validation (the extension only ever offers models from models.list, so provider-scoped catalog validity is enforced by AC #1 elsewhere, not here).

Memory: proposed additions for session-profile-selection.md and systemArchitecture.md reported to caller for review/application on main; not edited here (worktree/main split).

[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05] Review fix, commit 9a6df41 on task-97-model-on-send: `this.resumed` in chat-panel.ts is only cleared on daemon reconnect (~line 427) or a NotAttached sessions.send failure (~1239-1255), so a session resumed earlier whose runner has since exited on its own (status done) still reads as resumed when setModel runs. sessions.setModel then rejected with DaemonRpcError code RpcErrorCodes.NotAttached and the pick was lost behind an error message. Fixed: catch matches on error.code (not message text); on NotAttached, delete sessionId from `resumed`, store the pick in `pendingModels`, and treat it as the same no-runner case as the already-not-resumed branch (no failure posted). Added extension test "holds the pick and reports no failure when a stale-resumed session's runner already exited": setModel throws NotAttached after an earlier real resume, asserts no `type: 'error'` posted, and that the next send carries the pick into sessions.resume.

Verified: pnpm --filter vsagent exec vitest run test/chat-panel-model-pick.test.ts -- 5 passed. Full extension suite: 417 passed, 6 failed (same pre-existing webview-dist-not-built failures noted in the prior entry, unrelated). tsc build clean.

Second point raised in review, investigated and intentionally left unfixed: daemon resume() (server.ts ~line 3526) returns `{ok:true}` early when `this.runners.has(sessionId)` is already true, before even reading `params.model` -- so if a pending pick reaches ensureResumed() in a window where the daemon already has a live runner for that session (e.g. another window/client resumed it first), the model is silently never applied. ensureResumed() does not check the resume response content and unconditionally deletes the pending model on any successful call, so the pick is dropped with no error in that race. Confirmed this is real but did not fix it: closing it needs the daemon to notice the already-attached case and issue a sessions.setModel-equivalent switch instead (or the extension to detect early-return and retry via setModel), which is is more than a trivial change and needs its own test coverage -- flagging for a follow-up rather than expanding this task past its ~15-tool-call review-fix budget.

[c8ace180-6846-4cd7-a0b8-fdae01380553 + subagent] Review-fix pass on the merged per-provider model list cache (commits bccf788, d72b396 on branch task-97-model-list-fixes, worktree .claude/worktrees/task-97-model-list-fixes):

1) Keyed cache by provider+profile: added runnerContext (Map<sessionId, {provider, profileId}>) recorded by attach() alongside every this.runners.set/.delete. listModels() now scopes candidates to same provider AND same profileId (undefined = unprofiled group); only the unprofiled group ever feeds or reads modelListCache/model-list-cache.json. A profiled runner's catalog is served live to its own session but never persisted or given to another profile/unprofiled session.
2) listModels() calls findSessionAnywhere at most once, only when the target has no own runner (uses runnerContext for a live target, and for other live runners in the candidate loop -- no per-runner findSessionAnywhere fan-out, so no more per-Codex-runner live thread reads on every models.list).
3) When findSessionAnywhere misses for a runner-less target, provider is no longer defaulted to 'claude': returns [] and never writes the cache. Own-runner provider/profile come from runnerContext, not a guess.
4) model-list-store.ts and profile-fallback-store.ts: saveModelListStore/saveProfileFallbackStore now write to a temp file in the same dir and rename into place (atomic), instead of writeFile in place.
5) resume() (server.ts): the already-attached early return now applies params.model via a new setRunnerModel() helper (also used by sessions.setModel) when it differs from the runner's current model, instead of silently dropping it when another client won the race to resume first.

Tests: packages/daemon/test/model-list-profile-scope.test.ts (new, 4 cases: profiled runner never pollutes/serves the shared cache in memory or on disk; two live unprofiled runners of the same provider fall through to each other; unknown session returns [] and leaves the cache file untouched; saveModelListStore leaves no .tmp file behind). packages/daemon/test/runner-rpc.test.ts: added "sessions.resume with a model on an already-attached session switches the model instead of dropping it".

Verified: pnpm --filter @vsagent/daemon build clean; pnpm --filter @vsagent/daemon test -- 1081 passed, 5 skipped (up from 1076/5 before this pass, no regressions).

Documentation: grepped _memory/basicTruths/systemArchitecture.md for "models.list"/"modelListCache" -- no sentence describes the daemon's models.list RPC or its per-provider cache (the one hit, ModelDiscoveryService/model-catalog-discovery, is a different, unwired feature). No architecture update needed for this pass.

Not done / still open: none of the 5 review findings from the prior note remain outstanding. Not independently re-verified: the extension-side chat-panel.ts postModels routing (confirmed by reading the code that a profiled session with a resolved profile never calls models.list at all, so daemon-side profile scoping mainly protects the edge case of a profiled session with no resolved profile, or another session sharing that profile) -- no extension-side test was added or run in this pass, out of scope per the brief (daemon-only files).

[c8ace180-6846-4cd7-a0b8-fdae01380553] Merged review fixes (2e548c5): model lists scoped by provider and profile via per-runner context recorded at attach; profiled catalogs never cached; unknown sessions get [] without touching the cache; atomic store writes; resume with model on an attached runner applies it. Orchestrator added runnerContext.clear() on close. Daemon suite on main: 1085 passed, 5 skipped. Remaining: AC #3 (fetch list at daemon start when none saved), AC #5 for it; live check in VS Code.

[c8ace180-6846-4cd7-a0b8-fdae01380553 + subagent task-97-startup-model-fetch] Implemented AC #3 (startup model-list fetch when none saved), worktree .claude/worktrees/task-97-startup-model-fetch, branch task-97-startup-model-fetch, commit cc83557.

packages/daemon/src/runners/claude-sdk.ts: exported findClaudeExecutable; added fetchClaudeModelList(cwd) which starts a bare SDK query() whose prompt is an async iterable that never yields, reads queryHandle.supportedModels(), then closes input and interrupts. No prompt is ever sent, so no turn runs and no Anthropic API call is made -- confirmed from sdk.d.ts: supportedModels() is documented (in the prewarm()/claim() doc block, same Query interface) as resolving from the CLI's initialize handshake response ("wait for the claim's answer and then describe the claimed session... as they would after a cold query()"), not from a turn. The generator is drained in the background only to keep the SDK's stdout reader pumping for the control response; never iterated by a caller.

packages/daemon/src/runners/codex.ts: extracted the model/list response parser out of CodexRunner.listModels into exported parseCodexModelList(result), reused by both the live-runner path and the new startup fetch -- a fresh CodexAppServerTransport issuing one model/list request with no thread created.

packages/daemon/src/model-list-fetch.ts (new): real per-provider fetchers (fetchClaudeModelListAtStartup, fetchCodexModelListAtStartup), each bounded by STARTUP_MODEL_LIST_FETCH_TIMEOUT_MS (20s).

packages/daemon/src/server.ts: listen() calls fetchMissingModelListsAtStartup() (stashed, not awaited) right after restoreModelListStore(). computeDefaultModelListFetchers() gates claude on findClaudeExecutable() + !readAuthRequired(), and codex on env.codexHome being set + isCodexInstalled() -- mirrors the same checks sessions.ts/observer.ts already use elsewhere. Each provider fetch is independently caught (Promise.allSettled); failure or timeout logs and leaves that provider's cache untouched, never fails or delays listen(). DaemonServerOptions.modelListFetchers lets tests inject fakes per provider, bypassing the availability gate entirely (a test-supplied entry always runs).

Tests: packages/daemon/test/model-list-startup-fetch.test.ts (new, 5 cases, all with injected fakes -- no real Claude/Codex process spawned): empty store fetches+saves one list per configured provider; a saved provider is not re-fetched; a failing fetch leaves that provider's cache empty without affecting the other or startup; a fetch that never resolves does not delay listen() (asserted <2s) and leaves the cache file absent; models.list for a done session (no runner, no sessionId) returns the fetched list straight from the persisted cache.

Verified: pnpm --filter @vsagent/daemon build (tsc -b + esbuild) clean; pnpm --filter @vsagent/daemon test -- 1090 passed / 5 skipped (up from 1085/5 before this pass, no regressions).

Not independently verified: no live VS Code / real daemon check (brief explicitly excluded starting the daemon or spending API tokens); the Claude "no turn" claim rests on the SDK's own doc comment for supportedModels() on Query (verified in sdk.d.ts) rather than a runtime trace of network calls, since exercising the real CLI was out of scope here.

Documentation: proposed addition for _memory/basicTruths/systemArchitecture.md (not edited here per worktree/main split) -- in the paragraph describing the daemon's per-provider model list cache (models.list / modelListCache, added by the profile-scoping pass on main): "When restoreModelListStore() finds no saved list for a provider, the daemon fetches one in the background at startup with a short-lived, disposable process (no session, no profile) and saves it through the same cache/store path, bounded by a timeout and gated on that provider being installed/authorized, so a done session's model picker is populated on a fresh install without ever starting that session."

[c8ace180-6846-4cd7-a0b8-fdae01380553 + subagent task-97-startup-model-fetch] Review fix, commit a1ba918 on task-97-startup-model-fetch: two issues from a review of the prior AC #3 commit (cc83557).

1) Process leak on timeout: withTimeout in model-list-fetch.ts only raced the OUTER fetchClaudeModelList(cwd) promise, so on expiry `await handle.supportedModels()` inside it stayed pending forever -- its own finally (input.close/interrupt/drain) never ran, and the CLI child process lived on for the daemon's whole remaining lifetime. Fixed: fetchClaudeModelList(cwd, timeoutMs) now owns the timeout and an AbortController passed via Options.abortController; on expiry it calls abortController.abort() (sdk.d.ts: "When aborted, the query will stop and clean up resources") before rejecting, so the CLI child is torn down for certain, then the same input.close()/interrupt()/drain cleanup runs in the finally as before. Confirmed via sdk.d.ts that Options.abortController exists and is documented to stop+clean up the query on abort.
   Codex path checked and left unchanged: fetchCodexModelListAtStartup's withTimeout wraps the outer promise the same way, but this is safe there -- transport.close() runs in a finally regardless of which promise rejects first, sends SIGTERM to the app-server child immediately (codex-app-server.ts close()), and also rejects any still-pending request() promise via its internal fail(), so nothing is left dangling as either a live process or an unsettled promise.

2) Side effects from settings: settingSources ['user','project','local'] plus default persistSession meant a home-directory fetch could still fire a project's SessionStart hook (if cwd happened to be inside a project) and would write a transcript under ~/.claude/projects that vsagent would then list as a session. Checked sdk.d.ts: settingSources gates which settings.json files are read at all ("When omitted, all sources are loaded... Pass [] to disable filesystem settings"), so dropping 'project'/'local' means a project's own hooks config is never read here, hook execution included -- there is no separate flag to disable hook execution once a source is loaded (sdk.d.ts: "SessionStart and Setup hook events are always emitted"). Chose settingSources: ['user'] (not []): sdk.d.ts documents supportedModels() on a claimed spare as narrowing by "the folder's availableModels", which can be a user-level policy, so dropping 'user' too risked under-reporting the catalog. This does not suppress a hook the user has configured at the GLOBAL/user level -- accepted as a narrow, user-owned exposure, not a project's. Also set persistSession: false (sdk.d.ts: "Sessions will not be saved to ~/.claude/projects/ and cannot be resumed later"), which directly stops this fetch from ever producing a transcript file.

Tests: packages/daemon/test/fetch-claude-model-list.test.ts (new): mocks '@anthropic-ai/claude-agent-sdk' query() with a fake handle whose supportedModels() never resolves; asserts fetchClaudeModelList(tmpdir(), 30) rejects with a timeout message, the AbortController passed in Options was aborted, and interrupt() was called -- exercises exactly the leak path that was broken. Existing model-list-startup-fetch.test.ts (5 cases, injected fetchers) re-run unaffected by the internal fetchClaudeModelList signature change.

Verified: pnpm --filter @vsagent/daemon exec vitest run test/fetch-claude-model-list.test.ts test/model-list-startup-fetch.test.ts -- 6 passed. Full suite: pnpm --filter @vsagent/daemon test -- 1091 passed / 5 skipped (up from 1090/5 before this pass, +1 for the new file, no regressions). tsc -b clean.

[c8ace180-6846-4cd7-a0b8-fdae01380553] Merged startup fetch (e35f4bf) after review fixes a1ba918 (abort on timeout; user settings only; persistSession false). Daemon suite on main: first run had 2 failures in detached-runner-cold-fallback.test.ts (TASK-99, another session; passes alone), rerun 1094 passed, 5 skipped. systemArchitecture.md gained a Model lists paragraph. Remaining: live check in VS Code (done session: pick model, send, confirm model; fresh cache: picker populated after daemon start).

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-21: confirmed 5ba5e36, 2e548c5 and e35f4bf on main. Owner confirmed live behavior (done session: pick model, send; picker populated after daemon start). Docs: systemArchitecture.md Model lists paragraph added at merge.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-28 17:41
---
executor: claude
session: f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05
starting: implementing AC #4 only (apply picked model on send/resume) in worktree task-97-model-on-send
---

created: 2026-09-28 17:58
---
f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05: implemented AC #4 (apply picked model on next resume), tests + full suite verification, builds clean. See notes.
---

created: 2026-09-28 18:02
---
f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05: review-fix commit 9a6df41 landed (stale-resumed NotAttached handling); resume()-already-attached model-drop race investigated and reported, not fixed.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Model lists are scoped per provider and profile with a persisted cache for the unprofiled group; the daemon fetches a list at startup with a short-lived process when none is saved (abort on timeout); picking a model on a done session is stored and applied on the next send via sessions.resume. Merged as 5ba5e36, 2e548c5, e35f4bf after several review fixes; daemon suite 1094 pass on main. Confirmed by the owner in VS Code.
<!-- SECTION:FINAL_SUMMARY:END -->
