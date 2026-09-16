---
id: TASK-17.2.3
title: Discover recursive task lineage from Claude and Codex evidence
status: Done
assignee:
  - '@codex'
created_date: '2026-09-08 00:20'
updated_date: '2026-09-16 17:33'
labels: []
dependencies:
  - TASK-17.2.2
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
parent_task_id: TASK-17.2
type: feature
ordinal: 17040
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Populate the task-tree registry from provider-qualified live and historical evidence, preserving unresolved ancestry and honest discovery coverage. Split Claude and Codex implementation into separate file-bounded checkpoints at execution time.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Provider fixtures demonstrate direct and nested lineage plus duplicate live and historical sightings
- [x] #2 Unknown parentage, lifetime and missing completion remain explicit rather than inferred from timing
- [x] #3 Discovery uses bounded transcript reads and does not regress existing Session.tasks projections
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Complete TASK-17.2.3.1 Claude bounded transcript evidence. 2. Complete TASK-17.2.3.2 Codex metadata evidence. 3. Verify both registry observation adapters and compatibility before daemon integration.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0ab43-0921-7b53-b9b9-60fa26895e3c] executor: codex; agent: /root; documentation maintenance only (TASK-80): canonical detached-work design moved to _memory/knowledgeBase/designs/m3-detached-work.md; doc-1 retained as a redirect. Implementation status unchanged.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @codex
created: 2026-09-08 00:47
---
executor: codex
session: 01a078fb-e803-7760-88fb-34eaf37d5dce
starting: Provider evidence adapters after verified registry integration.
---

author: @codex
created: 2026-09-08 04:32
---
[01a07812-63a6-7af0-9697-6335a841bf8c] executor: codex; agent: /root. Reordered M3 display by dependency and hierarchy: substrate, dock/shared projection, composer summary, gated periodic sampling. IDs, status, scope and dependencies unchanged.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a078fb-e803-7760-88fb-34eaf37d5dce] Claude and Codex recursive evidence adapters integrated. Provider-qualified identity, nested ancestry, partial coverage and unknown completion covered by fixtures. Root verified workspace build and 2143 passing tests (4 skipped); legacy Session.tasks unchanged. Live invalidation and RPC wiring follow in TASK-17.2.4.
<!-- SECTION:FINAL_SUMMARY:END -->
