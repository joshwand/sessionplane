---
id: TASK-67
title: Design the custom vsagent settings window
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-08 17:00'
updated_date: '2026-09-18 00:13'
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
- [ ] #1 Preset and custom providers, secure API keys, model selection, and per-agent default actions work through the custom panel.
- [ ] #2 General and profile environment rows support plain and secret save/replace/remove without persisting secret bytes in settings or display snapshots.
- [ ] #3 Scoped edits preserve inherited and advanced settings, reject stale writes, and report partial storage failures accurately.
- [ ] #4 Command and sidebar entry points open a singleton themed, keyboard-accessible panel; existing commands remain compatible.
- [ ] #5 Build, relevant automated tests, and feasible panel checks pass; canonical architecture and design reflect delivered behavior.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Implement and verify scoped host operations and secret-safe message contracts in an isolated worktree. 2. Implement provider panel and entry points, then the reusable environment editor in bounded worktree increments. 3. Adversarially review, run build and workspace tests, merge, and reconcile canonical documentation.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a081ed-870f-7742-9324-da20b25b0631] Standalone draft: _memory/knowledgeBase/designs/custom-settings-window.md. Main decisions: include Session defaults in first release, explicit Save/Discard, preserve shared provider credentials, defer network connection testing. Dirty-close host support and actual fallback wiring must be verified during implementation. Design only; no runtime tests required.

[01a081ed-870f-7742-9324-da20b25b0631] Added requested data model: existing persisted settings, profile validation invariants, secret key identities, scoped display snapshots, transient draft edits, save request/result contracts, conflict revisions, and example storage. Cross-checked protocol providers and extension resolvers; corrected subagent model UI to Same as primary because resolved custom profiles require an explicit subagent model. Design remains proposed/Pending Review. git diff --check passed; no runtime changes.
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
<!-- COMMENTS:END -->
