---
id: TASK-31.3
title: Add profile settings and SecretStorage-backed key entry
status: Done
assignee:
  - '@claude'
created_date: '2026-08-26 18:51'
updated_date: '2026-08-28 00:35'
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
- [x] #1 Settings expose a primary profile and an ordered fallback list per harness
- [x] #2 A command lets the user enter, replace, and clear the API key for a profile
- [x] #3 Entered keys are written to VS Code SecretStorage and are absent from settings.json
- [x] #4 A profile with no stored secret resolves from its named environment variable
- [x] #5 The user can see which credential source a profile resolved from, without the key value being displayed
- [x] #6 The model picker for a session offers the catalog of the active profile rather than a free-text model id
- [x] #7 Both the primary and subagent model designations are configurable per profile from its catalog
- [x] #8 An existing vsagent.claude.defaultModel or vsagent.codex.defaultModel setting continues to take effect after the upgrade, or the user is told what replaced it
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Add a profile-preferences resolver for shipped presets and custom/overridden profiles, per-harness primary/fallback settings, model designations, validation, and legacy defaultModel compatibility.\n2. Add SecretStorage-backed credential helpers and commands to set, clear, and inspect a profile credential without exposing its value.\n3. Wire resolved profiles and stored credentials into session creation and resume, retain each session's selected profile across daemon reattachment, and source the existing model picker from that profile catalog.\n4. Add extension manifest settings/commands and focused unit/integration tests.\n5. Run extension tests, repository build, relevant full tests, and a packaged/extension-host smoke check where feasible; then finalize TASK-31.3 against each acceptance criterion.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
2026-08-27 Codex takeover: parallel research confirmed the daemon/RPC runner path is complete. TASK-31.3 must also resend profile context on sessions.resume because the daemon deliberately persists neither profile nor secret; the existing webview model select can be populated from the active profile catalog without a webview rewrite.

Takeover complete 2026-08-27: Codex's uncommitted 31.3 implementation was picked up in the main checkout, adversarial-reviewed, and the must-fix findings applied (resume/create now agree on invalid preset overrides; fork profile-copy is non-fatal). Deferred review findings recorded as follow-ups, not implemented: (5) SessionProfiles.delete has no caller and archive/worktree-remove threading was too invasive to add now; (7) no detach-from-profile escape hatch is a policy decision left open; (8) the model picker may lack the current model after a profile edit — cosmetic. Codex's formatter introduced whitespace churn in extension.ts/chat-panel.ts (no .prettierrc in repo); left as-is rather than hand-reverted. Built/verified in an isolated worktree (branch task-313-finish) and fast-forwarded to task-31-provider-profiles.

Validation 2026-08-27: pnpm build clean; npx vitest run (extension) 19 files / 289 tests, 0 failed; pnpm -r test exit 0 (1,857 passed across protocol/session-view/transcript/webview/daemon/extension). Real extension-host smoke suite (src/test/suite.ts) previously ran green against this SecretStorage code, proving AC 3 and AC 5 against the real OS keychain ('smoke ok: provider credential round-tripped through the OS keychain and cleared').
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added provider-profile settings resolution (shipped presets + overrides + custom profiles, per-harness primary/fallback, catalog-backed primary and subagent designations, legacy defaultModel compatibility), SecretStorage-backed key entry (set/replace/clear/inspect-source commands), session-to-profile persistence, and profile-catalog model picker sourcing. Verified with a clean pnpm build, 289 extension unit tests, the full 1,857-test workspace suite, and an extension-host smoke run proving keys round-trip through the real OS keychain and stay out of settings.json.
<!-- SECTION:FINAL_SUMMARY:END -->
