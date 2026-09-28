---
id: TASK-97
title: Choose the model for a done session before resuming it
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-28 17:40'
updated_date: '2026-09-28 17:58'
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
[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05] Implemented AC #4 only, in worktree task-97-model-on-send (branch task-97-model-on-send), commits 899ae5c and 3b9576f.

protocol/src/rpc.ts: sessions.resume params gained optional `model`.
daemon/src/server.ts resume(): passes params.model into resolveRequestedProfile (so a profiled resume's resolved.primaryModel reflects the pick) and sets start.model = params.model only when explicitly given -- NOT defaulted from resolvedProfile.primaryModel, which would silently override a plain resume's recorded model with the profile's own default (caught by a real regression in profile-rpc.test.ts, fixed before commit 3b9576f).
extension/src/chat-panel.ts: setModel on a session not in this.resumed now stores the pick in a new pendingModels map instead of calling ensureResumed; ensureResumed reads and clears it into the resume call. routeSessionUpdate and the subscribe() snapshot override session.model with the pending pick so the composer picker (which holds its own optimistic local state already) does not revert when an unrelated session.updated arrives before the next resume.

Tests: daemon/test/runner-rpc.test.ts new case "sessions.resume with a model starts the runner on that model" (fresh MODEL_PICK_SESSION fixture, appended at end of shared-server describe block to avoid disturbing modelRunner aliasing other tests rely on). extension/test/chat-panel-model-pick.test.ts (4 new cases: no daemon call and no resume on pick; pick carried into next resume+send; cleared after one use; already-resumed session still calls setModel directly).

Verified: daemon full suite 1076 passed/5 skipped (pre-existing, no regressions). extension full suite 416 passed, 6 failed -- all 6 pre-existing (webview dist not built in this worktree, unrelated to this change; confirmed via git stash before/after). protocol, daemon, transcript, session-view, extension all tsc-build clean.

Not done / out of scope: AC #1-3, #5 (models.list provider scoping, daemon-restart catalog listing, startup catalog fetch) belong to other TASK-97 pieces per the brief and were not touched. No catalog/validity check was added for the picked model on resume: create() and setModel already apply an unvalidated model straight through today, so resume mirrors that rather than inventing new validation (the extension only ever offers models from models.list, so provider-scoped catalog validity is enforced by AC #1 elsewhere, not here).

Memory: proposed additions for session-profile-selection.md and systemArchitecture.md reported to caller for review/application on main; not edited here (worktree/main split).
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
<!-- COMMENTS:END -->
