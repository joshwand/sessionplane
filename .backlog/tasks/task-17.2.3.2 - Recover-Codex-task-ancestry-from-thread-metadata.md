---
id: TASK-17.2.3.2
title: Recover Codex task ancestry from thread metadata
status: Done
assignee:
  - '@codex'
created_date: '2026-09-08 00:41'
updated_date: '2026-09-16 17:33'
labels: []
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
parent_task_id: TASK-17.2.3
type: feature
ordinal: 17060
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Produce task-registry observations from provider thread metadata and explicit agent events, including parentThreadId and legacy source.subAgent.thread_spawn parent IDs. Follow nested ancestry with bounded paginated reads, no guessed roots or automatic thread resume. Server wiring follows separately.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Fixtures recover direct and nested child threads from current and legacy parent evidence without confusing forks or housekeeping agents
- [x] #2 Unknown status or missing ancestors remain honest and retries/live-history sightings have stable qualified identity
- [x] #3 Pagination is bounded, missing/unsupported sources mark coverage incomplete, and legacy task projection remains unchanged
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Inspect generated thread/source types and catalog request conventions. 2. Add bounded paginated metadata discovery producing registry observations for proven descendants, explicit unresolved parentage and unknown status. 3. Test current/legacy parent evidence, forks/housekeeping exclusion, pagination/failure and identity stability; review and merge.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[] /root/codex_discovery: verified isolated worktree and began Codex metadata adapter reconnaissance.

[] Added bounded read-only Codex thread metadata discovery plus fixtures for current/legacy nested ancestry, source filtering, incomplete pagination, and TaskRegistry identity stability. Verified daemon-focused Vitest and TypeScript build.

[] Root review follow-up: added root metadata grouping read, cycle/root-self exclusion, missing-ancestor incomplete coverage, and deterministic duplicate metadata reconciliation. Focused tests now include these cases; Vitest and daemon tsc pass.

[] Final bounded review: replaced recursive/candidate-rescan ancestry passes with iterative linear traversal, validates root thread identity before grouping, marks filtered/missing ancestors incomplete, and projects duplicate status evidence as unknown/closed. Added deep-chain, root mismatch, filtered ancestor, status-conflict, and isolated temporary registry regressions. Verified focused Vitest and daemon tsc.

[01a078fb-e803-7760-88fb-34eaf37d5dce] Root independently reviewed and verified pnpm build and pnpm -r test: 2143 passed, 4 skipped. Earlier empty-bracket notes belong to executor codex, agent /root/codex_discovery, this parent session. Recursive traversal, contradictory statuses, provider root identity, and temp isolation reviewed and hardened.

[01a0ab43-0921-7b53-b9b9-60fa26895e3c] executor: codex; agent: /root; documentation maintenance only (TASK-80): canonical detached-work design moved to _memory/knowledgeBase/designs/m3-detached-work.md; doc-1 retained as a redirect. Implementation status unchanged.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @codex
created: 2026-09-08 00:58
---
executor: codex
session: 01a078fb-e803-7760-88fb-34eaf37d5dce
starting: Isolated Codex metadata adapter after Claude discovery merged.
---

author: @codex
created: 2026-09-08 04:32
---
[01a07812-63a6-7af0-9697-6335a841bf8c] executor: codex; agent: /root. Reordered M3 display by dependency and hierarchy: substrate, dock/shared projection, composer summary, gated periodic sampling. IDs, status, scope and dependencies unchanged.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a078fb-e803-7760-88fb-34eaf37d5dce] Implemented bounded current/legacy Codex ancestry discovery with honest coverage and read-only state. Eight adapter regressions plus full workspace build/tests pass; server integration follows separately.
<!-- SECTION:FINAL_SUMMARY:END -->
