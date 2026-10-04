---
id: TASK-31.13
title: Keep the typed API key when a profile save fails
status: To Do
assignee: []
created_date: '2026-10-02 17:17'
labels: []
dependencies: []
parent_task_id: TASK-31
ordinal: 223152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
In the settings window (packages/webview/src/settings/Settings.tsx), Save stashes the typed API key in keyToStore and stores it only after saveProfile succeeds. On any failed saveProfile or setProviderKey, the error handler (around lines 124-129) clears keyToStore and the key input, so the user must paste the key again after fixing the problem. This was seen when a profile save was rejected for a blank credential variable (since fixed by TASK-31.12); any validation or conflict failure still discards the key.

Keep the typed key in the input after a failed profile save so a retry stores it. Do not persist the key anywhere it is not today, and still clear it on success, on discard, and on switching profiles.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 After a rejected saveProfile, the API key input still holds the typed key and the next successful Save stores it via setProviderKey
- [ ] #2 After a failed setProviderKey that follows a successful profile save, the error message stays accurate and the user can retry without the profile save repeating
- [ ] #3 The key is still cleared on successful store, Discard, and switching profiles
- [ ] #4 Webview tests in test/custom-settings.test.tsx cover each case
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
