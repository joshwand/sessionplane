---
id: TASK-160.9
title: 'Copilot provider: Status, auth, runtime resolution and download'
status: To Do
assignee: []
created_date: '2026-12-01T21:43:47Z'
labels:
  - copilot
  - provider
dependencies:
  - TASK-160.3
  - TASK-160.7
references:
  - _memory/knowledgeBase/designs/copilot-provider.md
parent_task_id: TASK-160
ordinal: 314152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Subtask 7 of the approved Copilot provider design (_memory/knowledgeBase/designs/copilot-provider.md, section 10). SessionPlane is adding GitHub Copilot as a third agent provider through @github/copilot-sdk, behind the sessionplane.copilot.enabled flag. Files in scope: protocol `CopilotAvailability`, `copilot-status.ts`, `copilot-pool.ts` resolution, extension status UI and download command. Read the design sections relevant to these files before planning; facts marked [T] or [A] there still need verifying in this task.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 `daemon.status.copilot` distinguishes not-installed, signed-out, error, available
- [ ] #2 the runtime path setting and downloaded runtime are honoured in that order
- [ ] #3 the download verifies sha256 and refuses on mismatch
- [ ] #4 Gatekeeper quarantine is cleared or documented on macOS
- [ ] #5 a signed-out state is shown, not an empty catalog
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
