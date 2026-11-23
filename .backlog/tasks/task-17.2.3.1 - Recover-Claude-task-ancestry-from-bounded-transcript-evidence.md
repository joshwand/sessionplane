---
id: TASK-17.2.3.1
title: Recover Claude task ancestry from bounded transcript evidence
status: Done
assignee:
  - '@codex'
created_date: '2026-09-08 00:40'
updated_date: '2026-09-16 17:33'
labels: []
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
parent_task_id: TASK-17.2.3
type: feature
ordinal: 17050
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Produce task-registry observations from root/sidecar transcript evidence. Match Agent/Task spawn tool identities to child sidecars at every depth; leave missing or ambiguous ancestry unresolved. Bound transcript reads and report incomplete source coverage. Server wiring follows separately.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Fixtures recover a root and at least three nested subagents, including sidecars without metadata where result evidence names the child
- [x] #2 Missing/ambiguous ancestry, truncated reads and unverified completion remain explicitly unknown
- [x] #3 Identity does not change when parent evidence arrives or the same task is observed again; legacy task projection remains unchanged
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Inspect existing sidecar readers and spawn-result fixtures. 2. Add bounded Claude discovery adapter yielding provider-qualified TaskObservation records and truthful source coverage. 3. Test nested ancestry, missing metadata, ambiguity/truncation and registry identity stability; review and merge.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[/root/claude_discovery; parent 01a078fb-e803-7760-88fb-34eaf37d5dce] Implementing bounded standalone adapter in codex/m3-task-claude; no server or legacy task projection changes.

[/root/claude_discovery; parent 01a078fb-e803-7760-88fb-34eaf37d5dce] Checkpoint: standalone bounded Claude evidence adapter compiled; focused tests cover recursive root→A→B→C, result-only child identity, ambiguity/missing source, cross-source result rejection, strict tiny-budget unterminated source, and registry late-parent stability. Verified daemon tsc -b and focused Vitest (5 passing).

[01a0ab43-0921-7b53-b9b9-60fa26895e3c] executor: codex; agent: /root; documentation maintenance only (TASK-80): canonical detached-work design moved to _memory/knowledgeBase/designs/m3-detached-work.md; doc-1 retained as a redirect. Implementation status unchanged.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @codex
created: 2026-09-08 00:47
---
executor: codex
session: 01a078fb-e803-7760-88fb-34eaf37d5dce
starting: Claude discovery adapter in isolated worktree.
---

author: @codex
created: 2026-09-08 04:32
---
[01a07812-63a6-7af0-9697-6335a841bf8c] executor: codex; agent: /root. Reordered M3 display by dependency and hierarchy: substrate, dock/shared projection, composer summary, gated periodic sampling. IDs, status, scope and dependencies unchanged.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a078fb-e803-7760-88fb-34eaf37d5dce] Claude historical task discovery implemented through 9afa458. Root reviewed evidence matching and strict byte limits; workspace build/suite passed on 944ebf7 (2,134 passed/4 skipped), and root reran all 6 discovery regressions plus daemon tsc after the final unreadable-directory fix. Root-to-three-level ancestry, metadata fallback, late-parent stable identity and incomplete/ambiguous sources verified. No live runner or server wiring changed.
<!-- SECTION:FINAL_SUMMARY:END -->
