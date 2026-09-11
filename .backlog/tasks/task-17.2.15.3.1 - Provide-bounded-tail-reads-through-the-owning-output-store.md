---
id: TASK-17.2.15.3.1
title: Provide bounded tail reads through the owning output store
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-11 00:58'
updated_date: '2026-09-11 00:58'
labels:
  - m3
  - detached
dependencies: []
parent_task_id: TASK-17.2.15.3
ordinal: 172031
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Add an internal bounded tail-read primitive and authenticated supervisor transport so the formatter can select real head/tail cursor ranges without scanning up to131k forward pages or estimating raw bytes from escaped text. Preserve sole-writer output ownership; no public RPC expansion.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Tail reads return complete control-safe UTF-8 text with real validated cursor ranges under byte and line budgets, including retained gaps and binary rendering.
- [ ] #2 Tests prove bounded bytes and operation count, real head/tail integration inputs, and authenticated supervisor routing without daemon disk fallback.
<!-- AC:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-11 00:58
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; agent: /root. Starting internal owner-only bounded tail-read helper. Formatter checkpoint1bdf1de stays unmerged because dense output could require131k forward RPC reads and partial escaped text cannot yield exact raw cursor omissions.
---
<!-- COMMENTS:END -->
