---
id: TASK-67
title: Design the custom vsagent settings window
status: Done
assignee:
  - '@codex'
created_date: '2026-09-08 17:00'
updated_date: '2026-09-21 05:28'
labels:
  - settings
  - design
dependencies: []
references:
  - _memory/knowledgeBase/designs/custom-settings-window.md
type: feature
ordinal: 78000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Implement the custom vsagent Settings window specified in _memory/knowledgeBase/designs/custom-settings-window.md: provider forms and secure keys, reusable environment editor, scoped persistence, conflict detection, and existing settings compatibility. User requested implementation of the current design.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Preset and custom providers, secure API keys, model selection, and per-agent default actions work through the custom panel.
- [x] #2 General and profile environment rows support plain and secret save/replace/remove without persisting secret bytes in settings or display snapshots.
- [x] #3 Scoped edits preserve inherited and advanced settings, reject stale writes, and report partial storage failures accurately.
- [x] #4 Command and sidebar entry points open a singleton themed, keyboard-accessible panel; existing commands remain compatible.
- [x] #5 Build, relevant automated tests, and feasible panel checks pass; canonical architecture and design reflect delivered behavior.
- [x] #6 Settings presentation uses a single navigation hierarchy, native VS Code control and focus styling, and readable provider/environment layouts verified in dark, light, and narrow browser views.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Implement and verify scoped host operations and secret-safe message contracts in an isolated worktree. 2. Implement provider panel and entry points, then the reusable environment editor in bounded worktree increments. 3. Adversarially review, run build and workspace tests, merge, and reconcile canonical documentation.

4. Address user visual feedback: consolidate settings navigation, use native VS Code settings typography/controls/theme tokens, refine provider and environment layout; visually verify dark/light/narrow and keyboard states before review and merge.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a081ed-870f-7742-9324-da20b25b0631] Standalone draft: _memory/knowledgeBase/designs/custom-settings-window.md. Main decisions: include Session defaults in first release, explicit Save/Discard, preserve shared provider credentials, defer network connection testing. Dirty-close host support and actual fallback wiring must be verified during implementation. Design only; no runtime tests required.

[01a081ed-870f-7742-9324-da20b25b0631] Added requested data model: existing persisted settings, profile validation invariants, secret key identities, scoped display snapshots, transient draft edits, save request/result contracts, conflict revisions, and example storage. Cross-checked protocol providers and extension resolvers; corrected subagent model UI to Same as primary because resolved custom profiles require an explicit subagent model. Design remains proposed/Pending Review. git diff --check passed; no runtime changes.

[01a0b1db-108a-70c0-bed3-f87004e4c4a3] Shared secret-safe settings contract checkpoint created in feat/task-67-host (d21a53c, 3262cc0). Host, panel, and environment editor are isolated deliverables. Baseline suite is sandbox-blocked (daemon process inspection/network EPERM); final suite requires unrestricted local execution. Existing pnpm dependencies run with --config.verify-deps-before-run=false to avoid auto-install.

[01a0b1db-108a-70c0-bed3-f87004e4c4a3] Environment editor checkpoints 66b02c7/8735c8c: 7 focused tests and dependent build pass; protects dirty row drafts and labels inheritance. Host initial checkpoint eca2854 typechecks and passes 2 tests but review requires credential replacement conflict detection, relevant scope baselines, serialization, runtime target validation, and persistence edge cases. Panel adapter scope filtering is also being corrected before integration.

[01a0b1db-108a-70c0-bed3-f87004e4c4a3] Host final 89b12da independently verified: 11 service tests pass (credential conflict, serialized saves, malformed config preservation, sparse inheritance, primary/fallback deletion guards, compensated/partial writes). Panel builds with settings entry and native/sidebar commands; browser production fixture checked dark/light, 1200px/390px widths, no horizontal overflow, empty masked key display, secret input masking. Additional new-profile/key-failure retry and adapter ordering regressions are being completed before final full suite.

[01a0b1db-108a-70c0-bed3-f87004e4c4a3] Integrated implementation into main with ancestry preserved (abbcaf5). Full workspace build passed. Workspace test run: protocol 49, session-view 73, transcript 213, webview 880 passed; daemon 976 passed/5 skipped with 8 timeout-only failures. All 132 tests across those 7 daemon files passed on retry at maxWorkers=2 without increased timeouts. Full extension suite including adapter ordering/scope/singleton regressions: 400 passed. Actual vsce ls includes settings.js/settings.css and shared chunks. Final cross-form draft guards add two passing component regressions. Subagents: settings_host, settings_panel, settings_environment, settings_review; executor codex and parent session as above. Architecture/design reconciliation prepared in systemArchitecture.md, projectScope.md, repoStructure.md, and custom-settings-window.md.

[01a0b1db-108a-70c0-bed3-f87004e4c4a3] Final integration eaf49a8 rebuilt successfully on main; 13 custom settings/environment component tests passed on main. Five adapter tests cover singleton/scope/response ordering, 13 service tests cover persistence and conflicts. Canonical architecture, scope, structure, and custom settings design reconciled with implemented behavior. Browser fixture uses synthetic data; live VS Code SecretStorage/provider connection acceptance was not exercised.

[01a0b1db-108a-70c0-bed3-f87004e4c4a3] Visual baseline captured. Main defects: duplicate navigation consumes roughly half the editor width, equal-weight action buttons, and environment variable/value text collides at normal desktop widths. Visual refinement delegated to settings_native in feat/task-67-native; persistence behavior and host contracts stay unchanged.

[01a0b1db-108a-70c0-bed3-f87004e4c4a3] Native presentation checkpoint 45eee16 (settings_native; reviewed by native_review). Parent verified full workspace build; protocol 49, session-view 73, transcript 213, webview 884, extension 403 tests pass. Default daemon concurrency produced timing/cleanup failures; full daemon suite passed with 2 workers (984 passed, 5 skipped). Browser verified dark/light 1100px, 390px navigation/custom creation/environment/long values, masked secret entry, keyboard focus and injected high-contrast tokens. Added two navigation regressions; no tests removed. Updated custom-settings-window.md presentation specification. Reviewed systemArchitecture.md: ownership, persistence and interfaces unchanged, so no architecture update needed.

[01a0b1db-108a-70c0-bed3-f87004e4c4a3] Merged refinement with ancestry preserved in a7ec507. Parent rebuilt all packages on main and reran 15 focused settings tests successfully; final merged dark/light and narrow custom-provider creation browser checks pass. Live VS Code host/SecretStorage was not exercised in this visual refinement.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-08 17:02
---
executor: codex
session: 01a081ed-870f-7742-9324-da20b25b0631
Drafted scope/spec in main checkout; no implementation started. Reviewed current configuration schema, credential/environment helpers, and TASK-7/TASK-44 behavior. Draft includes Providers, Environment, Session defaults, secret lifecycle, scope inheritance, save conflicts, acceptance scenarios, and proposed decisions. Awaiting scope discussion; proposals are not recorded as approved.
---

created: 2026-09-18 00:12
---
executor: codex
session: 01a0b1db-108a-70c0-bed3-f87004e4c4a3
starting: User requested implementation of current Providers/Environment design; prior design-only status superseded. Preserve unrelated working tree changes.
---

created: 2026-09-21 05:06
---
executor: codex
session: 01a0b1db-108a-70c0-bed3-f87004e4c4a3
starting: Reopened on user feedback that the settings window is ugly and non-native. Refine presentation and navigation hierarchy while preserving settings behavior.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0b1db-108a-70c0-bed3-f87004e4c4a3] Implemented custom Providers/Environment settings, scoped persistence, secure keys, stale-edit protection, singleton entry points, and native-settings presentation. User visual feedback addressed with one navigation column, compact themed controls, clear single-column groups, quieter actions, responsive provider creation, and readable environment rows. Verified all package tests (daemon full retry passed at 2 workers), workspace and merged-main builds, 15 focused settings tests, dark/light/narrow browser interactions and high-contrast focus. Reconciled custom-settings-window.md; architecture responsibilities remain accurate. Prior architecture/scope/structure documentation remains current.
<!-- SECTION:FINAL_SUMMARY:END -->
