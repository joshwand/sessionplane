---
id: TASK-120
title: Expose daemon catalogs to settings consumers
status: In Progress
assignee:
  - '@codex'
created_date: '2026-10-04 05:43'
updated_date: '2026-10-04 05:55'
labels:
  - settings
  - models
dependencies:
  - TASK-90
references:
  - _memory/knowledgeBase/designs/custom-settings-window.md
  - _memory/knowledgeBase/designs/model-catalog-discovery.md
type: feature
ordinal: 231152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Provide additive daemon RPC access to unprofiled Claude/Codex model lists and provider endpoint discovery for the custom settings window. Preserve session callers, credential isolation and offline/manual choices.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A caller can select the unprofiled Claude or Codex catalog without a session or prompt, with an explicit refresh.
- [ ] #2 Discovery returns safe source/error status and merged model entries, caches by endpoint/configuration/credential, and preserves usable stale data on failed refresh.
- [ ] #3 Hostile or malformed RPC inputs are rejected safely and credentials never enter result catalogs or error messages.
- [ ] #4 Focused regression tests and integration verification pass; architecture and catalog design are reconciled.
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Delegate daemon/protocol changes in feat/settings-catalog. 2. Independently review and verify isolation/status/timeout tests. 3. Merge before settings host consumers and reconcile memory.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex; agent settings_catalog is implementing the bounded daemon prerequisite for TASK-89; parent owns integration and memory.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] settings_catalog implemented 5d0ed49, merged e435755. Parent independently verified 25 discovery/provider-list/settings-catalog tests, reviewed runtime validation and request isolation. Agent daemon build and 64 focused tests pass. Reconciled systemArchitecture.md and model-catalog-discovery.md for wired RPC, cache/error/timeout policy and CLI-auth isolation. Full integration verification remains before finalization.
<!-- SECTION:NOTES:END -->
