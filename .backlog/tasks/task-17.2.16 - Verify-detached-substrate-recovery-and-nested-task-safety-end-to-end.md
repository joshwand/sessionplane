---
id: TASK-17.2.16
title: Verify detached substrate recovery and nested-task safety end to end
status: Done
assignee:
  - '@codex'
created_date: '2026-09-08 03:19'
updated_date: '2026-09-16 17:33'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.6
  - TASK-17.2.7
  - TASK-17.2.14
  - TASK-17.2.15
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
parent_task_id: TASK-17.2
type: feature
ordinal: 17210
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Close TASK-17.2 against objective substrate evidence from doc-1 sections 15 and 16. This is the final daemon/provider acceptance checkpoint, not dock/composer UI acceptance or permission to enable unsupported nested controls.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Using an isolated VSAGENT_HOME and the built daemon, start a tiny job, end the initiating turn, restart the daemon, read continuing output, manually deliver/ack a sample, stop the job and verify its durable terminal record.
- [x] #2 Record provider-specific nested routing/permission and stop capability evidence, including supported/unsupported outcomes; live descendants and independent jobs are not terminated or relabelled by ancestor completion.
- [x] #3 Verify restart, PID-identity, retention and version-skew/resource-limit scenarios, plus independent build/full-suite results with test-count accounting; record remaining platform/provider limits explicitly.
- [x] #4 No production daemon or user-owned process is stopped for acceptance; any live-provider test uses an explicitly authorized isolated fixture and its actual result is recorded.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; audit /root/delivery_audit, root follow-up. Read-only acceptance audit found approved resource requirements not yet met: terminal registry records have no seven-day expiry and permanently consume max32 retained slots; output expiry runs load/explicit maintenance only; scoped supervisor stores each enforce their own budget so combined supervisor+adopted output lacks the approved aggregate128MiB enforcement. Required bounded fixes are being planned before final acceptance; no passing claim.

[01a09e92-d696-7f43-ab3e-645f349289ed] executor: codex; /root completed remaining .16.2/.16.6. Root verification: pnpm build and full workspace suite with two Vitest workers, 2434 passed/4 unchanged skips: protocol49, session-view73, transcript213, daemon934, webview829, extension336. Daemon count increased21 from prior913. Logs /private/tmp/vsagent-17-final-build.log and /private/tmp/vsagent-17-final-tests.log; integrated packages exactly match tested5c3cfea. Additional root nested routing/service/Claude-permission30cases passed. Claude/Codex recursive Stop remains explicitly unsupported; all provider behavior here uses isolated fake/mocked evidence, not a live-provider cancellation claim. Darwin process-start evidence remains second-resolution; managed control also requires authenticated supervisor/direct-child identity. No production processes signaled, deployment or periodic enablement.

[01a0ab43-0921-7b53-b9b9-60fa26895e3c] executor: codex; agent: /root; documentation maintenance only (TASK-80): canonical detached-work design moved to _memory/knowledgeBase/designs/m3-detached-work.md; doc-1 retained as a redirect. Implementation status unchanged.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @codex
created: 2026-09-08 03:19
---
executor: codex
session: 01a07812-63a6-7af0-9697-6335a841bf8c
agent: /root
created: approved remaining M3 scope decomposed at user request. To Do; implementation not started. One deliverable per isolated worktree/brief, sized for roughly 40 calls; split further if research shows more is required.
---

author: @codex
created: 2026-09-08 04:32
---
[01a07812-63a6-7af0-9697-6335a841bf8c] executor: codex; agent: /root. Reordered M3 display by dependency and hierarchy: substrate, dock/shared projection, composer summary, gated periodic sampling. IDs, status, scope and dependencies unchanged.
---

created: 2026-09-11 00:50
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; agent: /root. Beginning isolated fixture preparation and acceptance-gap fixes while manual delivery finishes; final acceptance remains dependent on .15.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a09e92-d696-7f43-ab3e-645f349289ed] All six acceptance children complete. Built-daemon recovery/manual delivery and seven-day expiry are integrated through 766e433. Independent workspace build and 2,434 tests pass, with four existing skips. Nested routing/permission safety uses isolated fixtures; current provider recursive Stop remains unavailable. No deployment.
<!-- SECTION:FINAL_SUMMARY:END -->
