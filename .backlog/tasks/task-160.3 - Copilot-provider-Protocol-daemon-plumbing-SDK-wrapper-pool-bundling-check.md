---
id: TASK-160.3
title: 'Copilot provider: Protocol, daemon plumbing, SDK wrapper, pool, bundling check'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-01T21:43:32Z'
updated_date: '2026-12-01T22:04:41Z'
labels:
  - copilot
  - provider
dependencies: []
references:
  - _memory/knowledgeBase/designs/copilot-provider.md
parent_task_id: TASK-160
ordinal: 308152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Subtask 1 of the approved Copilot provider design (_memory/knowledgeBase/designs/copilot-provider.md, section 10). SessionPlane is adding GitHub Copilot as a third agent provider through @github/copilot-sdk, behind the sessionplane.copilot.enabled flag. Files in scope: `protocol/src/types.ts` (`AgentProvider` adds `'copilot'`), zod enums and capability flag in `daemon/src/server.ts`, `daemon/esbuild.mjs`, new `runners/copilot-sdk.ts`, `copilot-pool.ts` (one stdio client, dev runtime resolution, telemetry off), extension flag setting in `extension/package.json`. Read the design sections relevant to these files before planning; facts marked [T] or [A] there still need verifying in this task.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 With the flag off the provider is rejected and not advertised
- [ ] #2 with it on the pool starts one runtime and `createSession` plus `getAuthStatus` succeed against a real account
- [ ] #3 `dist/daemon.mjs` opens a session (koffi, dynamic imports, `import.meta.url` verified)
- [ ] #4 the pool reuses one client for two leases and stops it after the linger
- [ ] #5 a unit test covers the pool against a fake client
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-12-01T22:04:41Z

---

executor: claude
session: 71b7a38b-08ca-443d-9a21-af33df74cd6c
starting: orchestrating; delegating implementation to a Sonnet agent in an isolated worktree

---
<!-- COMMENTS:END -->
