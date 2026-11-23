---
id: TASK-17.2.5
title: Preserve Claude nested permission provenance and control boundaries
status: Done
assignee:
  - '@codex'
created_date: '2026-09-08 02:26'
updated_date: '2026-09-16 17:33'
labels: []
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
parent_task_id: TASK-17.2
ordinal: 17100
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
First provider-specific nested control checkpoint: preserve SDK-reported agent/tool-call provenance through live permission events and replay. Keep exact owning session/request routing. Recursive stop remains read-only: Claude SDK does not document descendant scope or durable execution identity; Codex has no stopTask. No UI, jobs, provider launch or daemon restart.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Claude permission provenance survives live notifications and pending replay without guessed ancestry or execution authority
- [x] #2 Responses bind owning session/request; concurrent approvals and lost authority cannot resolve siblings or clear remaining attention
- [x] #3 Tests preserve read-only nested stop for unknown identity/scope and independent descendant lifetimes
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Carry optional Claude agentId/toolUseId through protocol, runner and server. 2. Test routing, concurrent pending approvals, abort/teardown and replay; retain disabled recursive stop. 3. Independently review, build and run full suite; merge isolated branch and record evidence gaps.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a07ed3-7265-7fc3-9398-4faa06ccc339] executor: codex; starting: Claude permission checkpoint; read-only evidence reviewer control_evidence confirmed stop-scope gap. Parent cwd /Users/dev/work/vsagent.

[01a07ed3-7265-7fc3-9398-4faa06ccc339] executor: codex; agent permission_review completed independent source review: no substantive findings in provenance forwarding, exact response routing, concurrent pending attention, or idempotent settlement. Recursive stop remains disabled. Reviewer ran 29 focused tests; parent identified test-fixture improvements (live query lifetime and constructor injection) for implementation agent before final independent verification.

[01a07ed3-7265-7fc3-9398-4faa06ccc339] executor: codex; agent permission_provenance reached clean compiling checkpoint c61d67f5a088d3a754b672a587713f13b4933d88, 31 focused tests passed. Parent independently ran pnpm build successfully. Final review found a weak parent-turn assertion (initial needs-input presence did not prove no intervening idle/running); agent strengthening test before full suite. No production stop capability enabled.

[01a07ed3-7265-7fc3-9398-4faa06ccc339] Final verification: 1044338 strengthens status-transition and wrong-request assertions, 4 focused permission tests passed before parent full suite. Earlier constructor-injection concern was refuted: server.runnerFactory is a documented public test seam, so its use is retained. Source tree on main matches the verified worktree.

[01a0ab43-0921-7b53-b9b9-60fa26895e3c] executor: codex; agent: /root; documentation maintenance only (TASK-80): canonical detached-work design moved to _memory/knowledgeBase/designs/m3-detached-work.md; doc-1 retained as a redirect. Implementation status unchanged.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-08 02:27
---
executor: codex
session: 01a07ed3-7265-7fc3-9398-4faa06ccc339
agent: permission_provenance
starting: isolated implementation in /private/tmp/vsagent-m3-permission-provenance; parent records Backlog provenance for delegated work.
---

author: @codex
created: 2026-09-08 04:32
---
[01a07812-63a6-7af0-9697-6335a841bf8c] executor: codex; agent: /root. Reordered M3 display by dependency and hierarchy: substrate, dock/shared projection, composer summary, gated periodic sampling. IDs, status, scope and dependencies unchanged.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a07ed3-7265-7fc3-9398-4faa06ccc339] Claude permission requests now retain optional provider agentId/toolUseId through live notification and replay, while replies stay bound to owning session/request. Concurrent prompts preserve needs-input; abort, timeout, response and teardown settle once. Recursive Stop remains disabled because provider scope/execution evidence is insufficient. Root reviewed and independently verified pnpm build and full suite: 2167 passed, 4 existing skips (protocol 47, session-view 73, transcript 213, webview 827, daemon 671+4 skips, extension 336). Tests cover callback provenance, concurrent/wrong-id replies, wrong session, replay, abort/teardown, parent-turn attention, and read-only descendant Stop; existing lifecycle regressions retain descendant state. Fast-forward integrated c61d67f5a088d3a754b672a587713f13b4933d88 and 1044338b5b2f990d6eb1a0b758c41deab211a776. No UI/breadcrumb mapping, provider acceptance, job work or daemon restart.
<!-- SECTION:FINAL_SUMMARY:END -->
