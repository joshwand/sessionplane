---
id: TASK-78.4
title: Capture README screenshots from the real extension
status: Done
assignee:
  - '@claude'
created_date: '2026-11-11T18:21:00Z'
updated_date: '2026-12-02T04:18:36Z'
labels: []
dependencies:
  - TASK-78.3
  - TASK-78.8
parent_task_id: TASK-78
ordinal: 256152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The repo has no images. Public readers need to see the sidebar and chat UI. Screenshots must come from the real extension running against a throwaway demo project with real, non-personal sessions; no fabricated content.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 No screenshot shows personal session content, real home paths, account names or credentials
- [x] #2 Images live under docs/images/ and are size-optimized
- [x] #3 Screenshots exist for the session sidebar, a chat showing tool calls and a diff, a permission card, and the settings editor (background-work dock dropped by user decision; chat comes from a cached session, not mid-stream)
- [x] #4 The README embeds the full-window hero image with alt text (user decision: hero only)
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[bd367283-2052-4d8e-860e-cea2082be935] Integration rule from the user: subtask code merges into branch task-78.4-screenshots; that branch merges into main only when all subtasks are complete. TASK-78.4.1 merged to main (2adef2b) before this rule.

[bd367283-2052-4d8e-860e-cea2082be935] User decisions: drop the background-work dock shot (dock never appeared for agent-started background Bash or a background subagent, despite m3-detached-work.md section 10); chat shot renders a cached finished session.

[bd367283-2052-4d8e-860e-cea2082be935] All subtasks Done. Merged to main in 43fd6b4. Docs: repoStructure.md describes scripts/screenshots and docs/images; no component design needed (dev tooling); systemArchitecture.md unchanged. Follow-up planning for full user docs is TASK-164.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-12-01T21:01:10Z

---

executor: claude
session: bd367283-2052-4d8e-860e-cea2082be935
starting: split into a scripted screenshot pipeline (Playwright Electron, scratch HOME, cached haiku sessions, live re-record on request) per user decisions

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[bd367283-2052-4d8e-860e-cea2082be935] Real, privacy-checked README screenshots from a scripted pipeline: cached haiku demo sessions in three throwaway projects, a scratch VS Code driven by Playwright with an isolated HOME, profile and daemon, 2x capture, page-text and file-tree privacy scans, lossless images in docs/images, and --live for the permission card. README shows a full-window hero shot. Background-work dock shot dropped by user decision. Verified by real runs and the full workspace build and tests.
<!-- SECTION:FINAL_SUMMARY:END -->
