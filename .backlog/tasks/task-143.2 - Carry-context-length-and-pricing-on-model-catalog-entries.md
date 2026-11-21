---
id: TASK-143.2
title: Carry context length and pricing on model catalog entries
status: In Progress
assignee:
  - '@claude'
created_date: '2026-11-21 20:09'
updated_date: '2026-11-21 20:23'
labels: []
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/model-picker.md
parent_task_id: TASK-143
ordinal: 266152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
With hundreds of similar model IDs, rows need metadata to be told apart. Add optional context length and pricing to ModelCatalogEntry and ModelChoice, filled only from provider metadata. The OpenRouter adapter currently drops both.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 ModelCatalogEntry and ModelChoice carry optional contextLength (tokens) and pricing (input and output per million tokens, USD), runtime-validated at the RPC boundary
- [ ] #2 The OpenRouter adapter fills both fields from the endpoint response
- [ ] #3 The OpenAI-compatible adapter fills a field only when the server response carries it; absent values are never estimated
- [ ] #4 Catalog merge preserves metadata for discovered entries and leaves shipped entries without metadata valid
- [ ] #5 Unit tests cover present, absent and malformed metadata
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-21 20:23
---
executor: claude
session: f13cb7e3-1864-4bad-b66d-535e16fb322b
starting: orchestrating; 143.1 and 143.2 delegated to Sonnet agents in separate worktrees
---
<!-- COMMENTS:END -->
