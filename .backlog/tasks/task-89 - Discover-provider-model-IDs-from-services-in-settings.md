---
id: TASK-89
title: Discover provider model IDs from services in settings
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-21 21:47'
updated_date: '2026-10-19 18:10'
labels:
  - settings
  - providers
dependencies:
  - TASK-90
references:
  - _memory/knowledgeBase/designs/custom-settings-window.md
  - packages/protocol/src/provider-presets.ts
  - 'https://platform.claude.com/docs/en/api/models/list'
  - >-
    https://openrouter.ai/docs/api/api-reference/models/list-all-models-and-their-properties
type: feature
ordinal: 185152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Follow-up to TASK-67: populate the primary and subagent model pickers in the custom settings window with current provider model IDs. TASK-89 owns the settings-window UI only — the pickers, their loading/error/stale-cache states, and preservation of manual IDs and saved selections. It consumes the catalog-discovery service delivered by TASK-90 rather than implementing its own fetching or caching; TASK-90 owns endpoint access, credential handling, per-endpoint/credential caching, and non-text-model filtering. Existing session-level Claude supportedModels and Codex model/list paths require started runners and are separate from settings discovery. Automatic harness compatibility guarantees, inference-based connection testing, and cross-provider canonical equivalence/fallback mapping are outside scope. Depends on TASK-90 for the discovery service this task consumes.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Users can populate and refresh both the primary and subagent model pickers from TASK-90's catalog-discovery service without starting a runner and without the UI layer making its own endpoint calls or handling credentials directly; large catalogs are searchable in both pickers.
- [ ] #2 The UI clearly surfaces the loading, authentication-failure, timeout and unsupported-discovery states reported by the discovery service, and remains usable when the discovery service is serving a stale cached list.
- [ ] #3 Manual IDs and saved selections survive errors or disappearance from remote results; refresh does not modify saved selections, defaults or canonical equivalence mappings.
- [ ] #4 Discovery excludes known unsuitable non-text models per the filtering applied by the discovery service; TASK-89's part is limited to ensuring unsupported servers retain manual entry in the UI.
- [ ] #5 Credentials remain in the extension host and go only to the intended discovery endpoint, never webview snapshots, model caches or logs.
- [ ] #6 Tests cover UI states (loading, authentication failure, timeout, unsupported discovery, stale cache), preserved selections/defaults/canonical mappings, and manual IDs; discovery-response and failure-path tests belong to TASK-90. Canonical settings design and architecture are reconciled at completion.
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Expose additive daemon catalog requests and safe host adaptation. 2. Implement searchable and refreshable model controls for provider profiles and CLI-auth defaults. 3. Verify status handling, catalog isolation, manual selections and secret boundaries, then reconcile documentation.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0b1db-108a-70c0-bed3-f87004e4c4a3] executor: codex; requested follow-up captured only, no implementation started.

[8e4c1148-460e-4488-a78e-e61c4cc84bec] Rescoped to settings-UI-only per user-approved edit: TASK-89 now consumes TASK-90's catalog-discovery service (fetching, credentials, caching, non-text filtering) instead of implementing its own; added dependency on TASK-90. No implementation performed.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor: codex. User requests daemon-backed model dropdowns throughout the expanded custom window, including Claude/Codex CLI-auth defaults (TASK-113). Canonical custom-settings-window.md now records proposed dual catalog paths: provider-selected unprofiled daemon lists for CLI defaults, endpoint discovery for profile selectors. Current models.list has only sessionId and cannot explicitly request Codex without a session; discovery service has no server/RPC wiring. These prerequisites need bounded implementation tasks when the expansion is approved. No implementation started; existing TASK-89 UI acceptance criteria remain in force.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex; agent settings_catalog committed 5d0ed49: additive provider-selected models.list and validated models.discover, source/error states, bounded timeout, full configuration/credential cache partition and stale retry. Agent daemon build and 64 tests pass. Parent reviewed code and independently passed 25 tests in model-discovery/model-list-provider/settings-catalog. Settings consumers remain; daemon prerequisite is TASK-120. Merge retained parent task plan and approval plus this agent checkpoint.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex; agent bridge_resume starting safe catalog bridge and scope fencing.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex; agent bridge_resume verified separate settingsModels bridge, saved-profile/host-secret resolution, noAuth and workspace trust gate, fallback catalogs and request/scope fencing. 39 focused host tests pass and extension tsc -b passes. Parent must update systemArchitecture.md and custom-settings-window.md with host ownership/trust/visibility behavior; no worktree memory edits. UI integration remains.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] agent openrouter_resume committed622ee8a: reusable ModelPicker with search, preserved saved selection, explicit manual Apply/Enter, source/error statuses and metadata callback. Agent20 component tests/typecheck/build pass; parent integration follows, preserving host bridge checkpoint during task-only merge conflict.

[01a0fb2c-4458-7671-ac40-a8e12f26a063; codex openrouter_resume] Starting catalog UI integration: independent target/scope/generation-aware model reads, separate CLI default catalogs and saved-profile discovery, explicit selected-entry persistence only, browser fixture and focused regression coverage.

[01a0fb2c-4458-7671-ac40-a8e12f26a063; codex openrouter_resume] Integrated ModelPicker with independent catalog hook: CLI provider/default lists and saved-profile discovery, target/scope/latest-request/generation fencing, and refresh restarting after all settled mutations or external snapshots even when drafts are retained. Refresh preserves drafts/defaults/canonical mappings; explicit chosen new entry alone enters profile catalog. Sparse preset overrides remain sparse while shipped catalog supports picker/validation. Hidden noAuth draft keys are not queued for storage. Verified webview typecheck, Vite build, 75 settings regressions before final review fixes and 42 targeted tests after (14 catalog + 28 custom); existing picker/default/environment counts unchanged. Browser fixture supports 180-model catalogs and error states. Parent must verify browser layout/accessibility and reconcile architecture/custom-settings/model-discovery docs on main; no memory edits here.

[01a0fb2c-4458-7671-ac40-a8e12f26a063; codex openrouter_resume] Review fix: selecting an existing/shipped model preserves pending Reset catalog override; only adding a new catalog entry cancels that reset. Two focused regression cases prove existing selection retains resetFields.catalog and new discovered selection cancels it with only selected metadata added. Webview typecheck and 16 catalog integration tests pass. No architecture/design contract change; parent integration documentation remains.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-04 05:40
---
executor: codex
session: 01a0fb2c-4458-7671-ac40-a8e12f26a063
starting: Implement daemon-backed settings catalogs with the approved expanded settings surface; prerequisite daemon wiring will be handled as a bounded increment.
---
<!-- COMMENTS:END -->
