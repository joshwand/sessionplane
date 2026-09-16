---
id: TASK-17.2.1
title: Define the recursive task protocol contract
status: Done
assignee:
  - '@codex'
created_date: '2026-09-08 00:18'
updated_date: '2026-09-16 17:33'
labels: []
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
parent_task_id: TASK-17.2
type: feature
ordinal: 17020
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
First verified increment of the approved recursive task foundation. Define additive identity, parentage, lifetime, control capabilities, paginated task RPCs and events without advertising unimplemented runtime support.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Task references and nodes represent arbitrary-depth delegation and unknown provider facts without changing existing task fields
- [x] #2 Task list/get/stop requests, updates/removals, capability and stable errors match the approved design
- [x] #3 Type fixtures and workspace build preserve compatibility for existing clients
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Inspect protocol conventions and approved doc-1. 2. Add recursive task types, RPCs/events, optional capability and stable errors without enabling runtime support. 3. Verify type fixtures and full build; review and merge the isolated branch.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a078fb-e803-7760-88fb-34eaf37d5dce] executor: codex; agent: /root/task_protocol; working in /private/tmp/vsagent-m3-task-protocol (codex/m3-task-protocol). Inspected protocol conventions and approved design; implementing protocol-only contract with no daemon capability advertisement.

[01a078fb-e803-7760-88fb-34eaf37d5dce] executor: codex; agent: /root/task_protocol; implemented additive TaskRef/TaskNode, tasks.list/get/stop, task events, optional DaemonStatus.capabilities.taskTree, and task-specific stable errors while preserving TaskNotFound -32009 and existing direct-task APIs. Added runtime plus separately tsc-checked type fixtures for nested/unresolved provider facts and old-client compatibility. Narrow validation passed before local deps were removed: Vitest task contract 2/2; tsc -p packages/protocol/test/tsconfig.json; tsc -b packages/protocol. Proper offline pnpm install is blocked because local store lacks @types/node@22.20.1; root is provisioning dependencies and will run full validation. Reviewer found no source defects; retry-uniqueness behavior remains intentionally deferred to registry task TASK-17.2.2.

[01a0ab43-0921-7b53-b9b9-60fa26895e3c] executor: codex; agent: /root; documentation maintenance only (TASK-80): canonical detached-work design moved to _memory/knowledgeBase/designs/m3-detached-work.md; doc-1 retained as a redirect. Implementation status unchanged.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @codex
created: 2026-09-08 00:19
---
executor: codex
session: 01a078fb-e803-7760-88fb-34eaf37d5dce
starting: Recursive task contract in isolated worktree; implementation delegated to GPT-5.6-Terra.
---

author: @codex
created: 2026-09-08 04:32
---
[01a07812-63a6-7af0-9697-6335a841bf8c] executor: codex; agent: /root. Reordered M3 display by dependency and hierarchy: substrate, dock/shared projection, composer summary, gated periodic sampling. IDs, status, scope and dependencies unchanged.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a078fb-e803-7760-88fb-34eaf37d5dce] Recursive task protocol committed as 0a0a91e and merged to main. Root independently reviewed and ran workspace build plus full test suite: 2,118 passed, 4 skipped; tsc contract fixtures passed. Adversarial source review clean; runtime retry-identity verification belongs to TASK-17.2.2. No runtime support advertised.
<!-- SECTION:FINAL_SUMMARY:END -->
