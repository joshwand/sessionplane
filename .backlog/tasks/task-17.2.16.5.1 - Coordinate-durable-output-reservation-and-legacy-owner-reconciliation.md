---
id: TASK-17.2.16.5.1
title: Coordinate durable output reservation and legacy owner reconciliation
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-11 01:18'
updated_date: '2026-09-11 06:32'
labels:
  - m3
  - detached
dependencies: []
parent_task_id: TASK-17.2.16.5
ordinal: 172151
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Implement a bounded resource service around the merged capacity ledger with injected verified-owner inventory and maintenance. Persist fixed legacy migration shares and keep admission closed until every owner is accounted for.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 New reservation identities exist before spawn; uncertain effects remain charged and proven pre-effect failures can release safely.
- [ ] #2 Missing or partial ledgers with existing owners trigger durable resumable reconciliation; no capture is admitted while aggregate ownership is unresolved.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a08db4-b63a-77c1-acfd-031a000dc684] /root/acceptance_provider resumed interrupted files and committed b068d01/702cec7. Resource reservation/reconciliation service compiles with10 focused tests; root review hardening applied to inventory readiness, durable migration plans, proof validation and rollback/effect race. Post-reserve failure cleanup follow-up and independent review remain; unmerged.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-11 01:18
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; agent: /root. Starting isolated reservation/reconciliation service using reviewed ledger and verified-owner callbacks.
---
<!-- COMMENTS:END -->
