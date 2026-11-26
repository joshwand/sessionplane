---
id: TASK-149.1
title: 'Spike: boot VS Code with the vsagent VSIX in an E2B Desktop sandbox'
status: To Do
assignee: []
created_date: '2026-11-26 07:28'
labels: []
dependencies: []
references:
  - _memory/knowledgeBase/designs/cloud-verification.md
parent_task_id: TASK-149
ordinal: 274152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Prove the E2B host works before building on it: real VS Code (Electron) with the built VSIX starts under the sandbox X display, and a screenshot and an MP4 come back to the Mac.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A script run from the Mac creates an E2B desktop sandbox, installs VS Code and the VSIX, and launches VS Code with the vsagent sidebar visible
- [ ] #2 A PNG screenshot showing the vsagent sidebar and a 30s+ MP4 recorded with ffmpeg x11grab are downloaded to an untracked directory
- [ ] #3 Required Electron flags and /dev/shm or GPU workarounds are recorded in the design
- [ ] #4 Cold start (sandbox create to VS Code window) and total wall clock are measured and recorded
- [ ] #5 The sandbox is killed at the end, including on failure
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
