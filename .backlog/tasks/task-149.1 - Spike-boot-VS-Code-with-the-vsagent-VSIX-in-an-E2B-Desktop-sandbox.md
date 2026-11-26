---
id: TASK-149.1
title: 'Spike: boot VS Code with the vsagent VSIX in an E2B Desktop sandbox'
status: Done
assignee:
  - '@claude'
created_date: '2026-11-26 07:28'
updated_date: '2026-11-26 07:39'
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
- [x] #1 A script run from the Mac creates an E2B desktop sandbox, installs VS Code and the VSIX, and launches VS Code with the vsagent sidebar visible
- [x] #2 A PNG screenshot showing the vsagent sidebar and a 30s+ MP4 recorded with ffmpeg x11grab are downloaded to an untracked directory
- [x] #3 Required Electron flags and /dev/shm or GPU workarounds are recorded in the design
- [x] #4 Cold start (sandbox create to VS Code window) and total wall clock are measured and recorded
- [x] #5 The sandbox is killed at the end, including on failure
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[a2e64c46-81e2-4890-a394-c67bac0714a8] Spike script on branch worktree-agent-a048878aa0197ae34 (1d87496), merged to main as 4c6ea70. One end-to-end run: stock E2B desktop template, VS Code 1.105.1, vsagent view rendered (screenshot inspected), MP4 h264 1600x900 63.3 s (ffprobe; frame at 50 s inspected, not blank). Timings: create 9.7 s, download+install 8.7 s, window 8.1 s. Launch flags recorded in the design; which are strictly required was not isolated, moved to TASK-149.2. Worktree agent could not log here because its branch predated the task commit. pnpm -r test passed on main after merge (protocol 85, session-view 75, transcript 257, webview 1189, daemon 1319 + 5 skipped, extension 741). Design updated: cloud-verification.md.

[a2e64c46-81e2-4890-a394-c67bac0714a8] Docs: cloud-verification.md updated with spike findings. systemArchitecture.md and repoStructure.md unchanged: the spike is a developer script outside the extension/daemon architecture, and repoStructure does not enumerate root scripts/.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-26 07:39
---
executor: claude
session: a2e64c46-81e2-4890-a394-c67bac0714a8
spike run by a Sonnet worktree subagent; orchestrator verified artifacts and merged
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added scripts/verify-cloud/spike.mjs, which boots VS Code with the vsagent VSIX in an E2B desktop sandbox, records the display with ffmpeg and downloads a screenshot and MP4, killing the sandbox in finally. Verified by one live run (screenshot and MP4 frame inspected, ffprobe 63.3 s) and the full workspace test suite. Findings recorded in _memory/knowledgeBase/designs/cloud-verification.md; flag minimisation deferred to TASK-149.2.
<!-- SECTION:FINAL_SUMMARY:END -->
