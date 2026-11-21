---
id: TASK-17.3
title: Build the detached-work dock
status: Done
assignee: []
created_date: '2026-08-24 06:06'
updated_date: '2026-11-21 09:44'
labels:
  - m3
  - detached
  - webview
dependencies:
  - TASK-17.2
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
parent_task_id: TASK-17
type: feature
ordinal: 17220
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Own the shared client work projection and the detailed background-work dock described in doc-1. TASK-17.3.1 owns the single extension/webview cache, reconnect reconciliation and count/state selectors consumed by both dock and composer. TASK-17.3.2 owns collapsed/expanded inspection; TASK-17.3.3 owns target-specific controls and failures; TASK-17.3.4 owns safe job-log terminal handoff.

The dock shows managed/observed jobs and explicitly backgrounded provider tasks, with distinct provenance and capabilities. It does not duplicate the composer summary, foreground blocking-card presentation or daemon lifecycle implementation. TASK-17.1 consumes this projection and the dock focus/expand interface; it does not build a second store or detailed task list. Manual-first sampling only; periodic enablement belongs to TASK-17.4.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 One shared client projection owns snapshots, revisions, reconnect/gap reconciliation and work selectors for dock and composer; duplicated task references are not double-counted.
- [x] #2 Collapsed background-only state shows accurate status and agent-unread information without including foreground blocking work.
- [x] #3 Expanded inspection distinguishes jobs from provider tasks, exposes appropriate output/transcript navigation and sampling state, and preserves provenance, nested breadcrumbs and own-state versus descendant rollups.
- [x] #4 Manual feed/sample, stop and terminal actions use exact target identities, advertised capabilities and explicit failure feedback; unsupported and stale controls remain unavailable.
- [x] #5 UI output reads never acknowledge agent unread cursors; periodic sampling stays unavailable until TASK-17.4 approval and implementation.
- [ ] #6 Keyboard-accessible expand/focus behavior is exposed to TASK-17.1; reconnect, stale state, targeted controls and safe fresh-terminal job-log handoff have automated coverage and applicable live acceptance.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Implement and verify shared client projection in TASK-17.3.1. 2. Build dock inspection in TASK-17.3.2. 3. Wire exact-target controls in TASK-17.3.3 and validated terminal handoff in TASK-17.3.4. 4. Review, independently build/test, merge each isolated increment and verify parent acceptance.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0a1a6-448e-77d3-ba37-70bd68eb0899] Shared projection, visible dock inspection, targeted controls and composer consumer are implemented, reviewed, tested and merged. TASK-17.3.1/.2/.3 and TASK-17.1 Done. Dock parent remains In Progress: AC6 includes safe terminal handoff and applicable Extension Host acceptance, which await the terminal design preference recorded in17.3.4. Root final suites passed2483 tests with4 existing skips; no production restart or deployment.

[01a0ab43-0921-7b53-b9b9-60fa26895e3c] executor: codex; agent: /root; documentation maintenance only (TASK-80): canonical detached-work design moved to _memory/knowledgeBase/designs/m3-detached-work.md; doc-1 retained as a redirect. Implementation status unchanged.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-21: closed by owner decision. AC6 left unticked: keyboard-accessible expand/focus, reconnect/stale/targeted-control coverage and live acceptance are not separately verified, and the safe fresh-terminal job-log handoff continues in TASK-17.3.4 (To Do, waiting on the terminal design preference).
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-08 03:24
---
executor: codex
session: 01a07812-63a6-7af0-9697-6335a841bf8c
agent: /root
Backlog decomposition and scope reconciliation only; no implementation or completion claimed.
Scope boundary: detailed background inspection/actions plus shared client data ownership; not the composer summary. Four To Do children added.
---

author: @codex
created: 2026-09-08 04:32
---
[01a07812-63a6-7af0-9697-6335a841bf8c] executor: codex; agent: /root. Reordered M3 display by dependency and hierarchy: substrate, dock/shared projection, composer summary, gated periodic sampling. IDs, status, scope and dependencies unchanged.
---

created: 2026-09-14 20:41
---
executor: codex
session: 01a0a1a6-448e-77d3-ba37-70bd68eb0899
agent: /root
starting: Continue approved Task 17 with shared client projection (17.3.1), then dock presentation and controls; substrate is complete, periodic sampling remains gated.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Shared work projection, collapsed and expanded dock inspection and exact-target controls with failure feedback are merged (17.3.1-17.3.3), consumed by the composer summary. Final suites at completion: protocol 49, session-view 73, transcript 213, daemon 934, webview 853, extension 361 passed. AC6 is not fully met: terminal job-log handoff remains in TASK-17.3.4.
<!-- SECTION:FINAL_SUMMARY:END -->
