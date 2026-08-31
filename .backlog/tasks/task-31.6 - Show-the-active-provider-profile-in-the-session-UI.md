---
id: TASK-31.6
title: Show the active provider profile in the session UI
status: To Do
assignee: []
created_date: '2026-08-31 00:02'
labels: []
dependencies:
  - TASK-31.3
documentation:
  - _memory/knowledgeBase/designs/session-profile-selection.md
parent_task_id: TASK-31
type: feature
ordinal: 63000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A session profile is invisible in the UI. SessionHeader.tsx:146-198 shows model, context, elapsed time, changes, cost and branch, but nothing about which endpoint the session is running against, so a user cannot tell an OpenRouter session from a subscription one, and an automatic quota fallback is only discoverable by reading the daemon log.

Session.activeProfileId and Session.profileHistory already exist in packages/protocol/src/types.ts:152-171 and the daemon already merges them onto every published session record (server.ts:905). Nothing in the webview reads either field, so this is wiring rather than new plumbing.

Design: _memory/knowledgeBase/designs/session-profile-selection.md (showing the active profile).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The session header shows the active profile display name next to the model tag
- [ ] #2 The chip is hidden for a session with no profile rather than showing a placeholder
- [ ] #3 The chip tooltip carries the most recent profileHistory entry, so a quota fallback is discoverable without reading the daemon log
- [ ] #4 A session restored after a daemon restart still shows its profile, from the persisted fallback store
- [ ] #5 Tests cover a profiled session, an unprofiled session, and a session that switched profile at least once
<!-- AC:END -->
