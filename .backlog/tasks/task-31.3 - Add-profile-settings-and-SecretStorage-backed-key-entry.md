---
id: TASK-31.3
title: Add profile settings and SecretStorage-backed key entry
status: In Progress
assignee:
  - '@claude'
created_date: '2026-08-26 18:51'
updated_date: '2026-08-27 19:54'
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

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Three deliverables, partitioned by file. A concurrent session owns packages/daemon and packages/protocol/src/rpc.ts for TASK-31.2, so 31.3 stays in packages/extension and packages/webview and treats protocol provider types as read-only.

A. Profile settings resolution (ACs 1, 7, 8). New packages/extension/src/profile-preferences.ts reading through the existing ConfigurationReader seam: primary profile id and ordered fallback list per harness, per-profile model designations drawn from the catalog, user catalog overrides via withCatalogOverrides, and a documented answer for an existing vsagent.claude.defaultModel / vsagent.codex.defaultModel. Adds the contributes.configuration entries in packages/extension/package.json. Unit tested against plain objects, as preferences.ts already is.

B. SecretStorage key entry (ACs 2, 3, 4, 5). New packages/extension/src/profile-secrets.ts over a narrow structural SecretStorage seam, plus commands to enter, replace, and clear a profile key, and a credential-source readout that names the source without displaying the value. Registered in extension.ts and package.json contributes.commands.

C. Catalog-backed model picker (AC 6). The session model picker offers the active profile catalog rather than free text.

Verification: unit tests per deliverable, then a real VS Code run proving a key round-trips through the OS keychain and is absent from settings.json - AC 3 cannot be closed from a unit test against a fake.
<!-- SECTION:PLAN:END -->
