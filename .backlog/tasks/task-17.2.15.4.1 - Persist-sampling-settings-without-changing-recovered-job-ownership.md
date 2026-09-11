---
id: TASK-17.2.15.4.1
title: Persist sampling settings without changing recovered job ownership
status: Done
assignee:
  - '@codex'
created_date: '2026-09-11 01:05'
updated_date: '2026-09-11 01:12'
labels:
  - m3
  - detached
dependencies: []
parent_task_id: TASK-17.2.15.4
ordinal: 172041
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Add a dedicated serialized registry sampling mutation for the manual-delivery RPC integration. Preserve recovered identity/control status, lifecycle, immutable provenance, output overlay and shared revision/audit behavior.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Sampling-only updates survive restart, preserve recovered unknown/control and newer output overlays, and never acknowledge agent output.
- [x] #2 Tests verify target switching, validated manual/off settings, immutable creation/lifecycle preservation and failed persistence visibility.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; implementation /root/adopt_rpc; independent review /root/acceptance_provider; root verification/integration /root. Integrated e898ba6 preserving ancestry. Sampling-only mutation preserves recovered authority, lifecycle and output overlay; target switch requires replacement reader cursor and resets target-specific stats, manual/off clears old periodic interval. Root workspace build and27 focused registry tests passed (5 added). Parent server integration waits on bounded formatter; no provider or reader effects here.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-11 01:05
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; agent: /root. Starting registry-only sampling persistence in isolated worktree; no server or output cursor writes.
---
<!-- COMMENTS:END -->
