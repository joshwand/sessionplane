---
id: TASK-31.3
title: Add profile settings and SecretStorage-backed key entry
status: To Do
assignee: []
created_date: '2026-08-26 18:51'
updated_date: '2026-08-27 07:25'
labels: []
dependencies:
  - TASK-31.1
parent_task_id: TASK-31
ordinal: 54000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Give the user a way to define profiles, supply keys, and choose models. Settings currently contribute only vsagent.claude.defaultModel, vsagent.codex.defaultModel, and vsagent.defaultPermissionMode (packages/extension/package.json), read through packages/extension/src/preferences.ts:19-22.

Add per-harness profile configuration alongside those: which profile is primary, the ordered fallback list, and per profile the two model designations drawn from its catalog. The existing defaultModel settings become the primary designation of the default profile rather than surviving as a parallel mechanism, so decide and record what happens to a user who already has one set.

API keys are entered through a command or settings affordance and written to VS Code SecretStorage, keyed by profile id, so they land in the OS keychain rather than settings.json. When no secret is stored for a profile, fall back to reading the ambient environment variable the profile names, and make that source visible so the user can tell which one is in play.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Settings expose a primary profile and an ordered fallback list per harness
- [ ] #2 A command lets the user enter, replace, and clear the API key for a profile
- [ ] #3 Entered keys are written to VS Code SecretStorage and are absent from settings.json
- [ ] #4 A profile with no stored secret resolves from its named environment variable
- [ ] #5 The user can see which credential source a profile resolved from, without the key value being displayed
- [ ] #6 The model picker for a session offers the catalog of the active profile rather than a free-text model id
- [ ] #7 Both the primary and subagent model designations are configurable per profile from its catalog
- [ ] #8 An existing vsagent.claude.defaultModel or vsagent.codex.defaultModel setting continues to take effect after the upgrade, or the user is told what replaced it
<!-- AC:END -->
