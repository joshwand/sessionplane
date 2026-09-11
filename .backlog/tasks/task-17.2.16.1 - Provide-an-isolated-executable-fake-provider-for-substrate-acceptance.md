---
id: TASK-17.2.16.1
title: Provide an isolated executable fake provider for substrate acceptance
status: Done
assignee:
  - '@codex'
created_date: '2026-09-11 00:46'
updated_date: '2026-09-11 01:04'
labels:
  - m3
  - detached
dependencies: []
parent_task_id: TASK-17.2.16
ordinal: 17211
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Supply a deterministic executable Codex app-server fixture with isolated persisted threads and controllable turns for the built-daemon acceptance in TASK-17.2.16. This uses no real provider credentials or production stores.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Executable JSONL fixture supports daemon discovery, session creation/resume, authoritative user messages and controlled turn completion across restart.
- [x] #2 Focused fixture verification runs with isolated storage and no real provider fallback.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a08db4-b63a-77c1-acfd-031a000dc684] Implementation /root/acceptance_provider checkpoints ea9ac78,c1e2cb4,f6c9bc5 provide isolated executable fixture and fresh shared state across catalog/feed/runner processes. Root workspace build and focused2 tests passed. Independent /root/adopt_rpc review requires turn-bound completion signals and condition-based waits; fixes underway before integration.

[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; implementation /root/acceptance_provider; independent review /root/adopt_rpc; root verification/integration /root. Integrated branch through d06348c with ancestry preserved. Executable fixture now shares fresh state across runner/feed/catalog transports, persists exact user messages and requires matching turn identity for completion. Root workspace build passed and focused2 tests passed after final stale-turn fix. No real provider credentials/stores or production daemon used.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-11 00:46
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; agent: /root. Decomposed existing acceptance scope into executable provider fixture and built-daemon scenario; not yet implemented.
---

created: 2026-09-11 00:50
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; agent: /root. Starting executable fake provider fixture in an isolated worktree, with no real accounts or stores.
---
<!-- COMMENTS:END -->
