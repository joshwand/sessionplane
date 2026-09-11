---
id: TASK-17.2.16.1
title: Provide an isolated executable fake provider for substrate acceptance
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-11 00:46'
updated_date: '2026-09-11 00:50'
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
- [ ] #1 Executable JSONL fixture supports daemon discovery, session creation/resume, authoritative user messages and controlled turn completion across restart.
- [ ] #2 Focused fixture verification runs with isolated storage and no real provider fallback.
<!-- AC:END -->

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
