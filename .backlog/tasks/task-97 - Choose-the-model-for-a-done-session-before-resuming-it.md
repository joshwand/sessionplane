---
id: TASK-97
title: Choose the model for a done session before resuming it
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-28 17:40'
updated_date: '2026-09-28 17:41'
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

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-28 17:41
---
executor: claude
session: f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05
starting: implementing AC #4 only (apply picked model on send/resume) in worktree task-97-model-on-send
---
<!-- COMMENTS:END -->
