---
id: TASK-97
title: Choose the model for a done session before resuming it
status: To Do
assignee: []
created_date: '2026-09-28 17:40'
updated_date: '2026-09-28 17:45'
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
<!-- SECTION:NOTES:END -->
