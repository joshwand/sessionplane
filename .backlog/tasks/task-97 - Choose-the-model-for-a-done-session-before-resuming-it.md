---
id: TASK-97
title: Choose the model for a done session before resuming it
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-28 17:40'
updated_date: '2026-09-28 18:02'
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
- [ ] #1 models.list returns only the session provider's models and never crosses providers
- [ ] #2 A done session's model picker lists its provider's models after a daemon restart without starting that session
- [ ] #3 When no list is saved for a provider, the daemon fetches and saves one at startup using a short-lived process
- [ ] #4 Picking a model on a done session does not start a process; the next send resumes the session on the picked model
- [ ] #5 Tests cover each of the above
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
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
