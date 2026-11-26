---
id: TASK-149.2
title: 'Build a custom E2B template with VS Code, Node, pnpm and the Claude CLI'
status: Done
assignee:
  - '@claude'
created_date: '2026-11-26 07:28'
updated_date: '2026-11-26 08:32'
labels: []
dependencies:
  - TASK-149.1
references:
  - _memory/knowledgeBase/designs/cloud-verification.md
parent_task_id: TASK-149
ordinal: 275152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Bake the per-run setup from the spike into an E2B template so runs start without downloads.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Template definition is in the repo and builds reproducibly with a pinned VS Code version
- [x] #2 A sandbox from the template reaches a VS Code window without network downloads
- [x] #3 Measured cold start from the template is recorded in the design
- [x] #4 Launch with the smallest set of Electron flags that still renders, each removed flag tested once; result recorded in the design
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[a2e64c46-81e2-4890-a394-c67bac0714a8] Built E2B template vsagent-verify (id nysjlo44rb2g26srza0c) via Sonnet worktree subagent; branch worktree-agent-a33d24f9cf5f4e6c8 (465946b, 134f321) merged as 5b30109. Orchestrator checks: final-run PNG inspected (vsagent view, window full width); a template sandbox reports node v22.23.5, pnpm 10.12.1, claude 2.1.332, code 1.105.1, ffmpeg and xdotool present. Flag minimisation: only --disable-workspace-trust required; --skip-welcome kept for clean screenshots. setStartCmd must be omitted (build exit 127). pnpm -r test passed on main after both merges. Docs: cloud-verification.md updated. systemArchitecture.md and repoStructure.md unchanged: verify-cloud is developer tooling outside the extension/daemon architecture, and repoStructure does not enumerate root scripts/.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-26 08:08
---
executor: claude
session: a2e64c46-81e2-4890-a394-c67bac0714a8
starting: delegated to a Sonnet worktree subagent
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added the vsagent-verify E2B template (VS Code 1.105.1, Node 22, pnpm, Claude CLI) with a build script, pointed spike.mjs at it, moved artifacts to the main checkout's .verify-runs, sized the window to the screen, and reduced launch flags to those required. Verified by live template runs (screenshot and MP4), a tool-version probe in a template sandbox, and the full test suite.
<!-- SECTION:FINAL_SUMMARY:END -->
