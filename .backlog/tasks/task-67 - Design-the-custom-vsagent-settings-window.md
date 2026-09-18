---
id: TASK-67
title: Design the custom vsagent settings window
status: Pending Review
assignee:
  - '@codex'
created_date: '2026-09-08 17:00'
updated_date: '2026-09-18 00:09'
labels:
  - settings
  - design
dependencies: []
references:
  - _memory/knowledgeBase/designs/custom-settings-window.md
type: docs
ordinal: 78000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Draft a reviewable scope and UX specification for a custom settings panel. Provider profile JSON and the separate environment secret reference workflow are too complicated. Cover direct secure secret entry, provider forms, scopes, existing settings compatibility, save behavior, and testable acceptance scenarios. Design only; implementation is not started.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A standalone draft specifies provider setup, environment secrets, settings scopes, save behavior, compatibility, and acceptance scenarios.
- [ ] #2 Proposed scope and unresolved product decisions are clearly presented for user review.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Inspect current configuration and credential behavior; write a standalone proposed spec in the main checkout; present scope and decisions for review.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a081ed-870f-7742-9324-da20b25b0631] Standalone draft: _memory/knowledgeBase/designs/custom-settings-window.md. Main decisions: include Session defaults in first release, explicit Save/Discard, preserve shared provider credentials, defer network connection testing. Dirty-close host support and actual fallback wiring must be verified during implementation. Design only; no runtime tests required.

[01a081ed-870f-7742-9324-da20b25b0631] Added requested data model: existing persisted settings, profile validation invariants, secret key identities, scoped display snapshots, transient draft edits, save request/result contracts, conflict revisions, and example storage. Cross-checked protocol providers and extension resolvers; corrected subagent model UI to Same as primary because resolved custom profiles require an explicit subagent model. Design remains proposed/Pending Review. git diff --check passed; no runtime changes.

[01a081ed-870f-7742-9324-da20b25b0631] executor: codex. Simplified canonical custom-settings-window.md at user request: Providers + Environment only; retained compact persisted model; removed generic field/save contracts, compensating transactions, full provenance/launch preview, mandatory close interception, and exhaustive advanced forms. Explicit per-operation outcomes and basic stale-form checks remain. Session defaults and advanced editing use existing Settings/JSON. Pending Review; no implementation. Documentation-only change: systemArchitecture.md unchanged because shipped architecture is unaffected. git diff --check passed.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-08 17:02
---
executor: codex
session: 01a081ed-870f-7742-9324-da20b25b0631
Drafted scope/spec in main checkout; no implementation started. Reviewed current configuration schema, credential/environment helpers, and TASK-7/TASK-44 behavior. Draft includes Providers, Environment, Session defaults, secret lifecycle, scope inheritance, save conflicts, acceptance scenarios, and proposed decisions. Awaiting scope discussion; proposals are not recorded as approved.
---
<!-- COMMENTS:END -->
