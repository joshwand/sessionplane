---
id: TASK-78.4
title: Capture README screenshots from the real extension
status: In Progress
assignee:
  - '@claude'
created_date: '2026-11-11T18:21:00Z'
updated_date: '2026-12-01T21:15:59Z'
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
- [ ] #1 Screenshots exist for the session sidebar, a streaming chat showing tool calls and a diff, a permission card, the settings editor, and the background-work dock
- [ ] #2 No screenshot shows personal session content, real home paths, account names or credentials
- [ ] #3 Images live under docs/images/ and are size-optimized
- [ ] #4 The README embeds the images with alt text
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[bd367283-2052-4d8e-860e-cea2082be935] Integration rule from the user: subtask code merges into branch task-78.4-screenshots; that branch merges into main only when all subtasks are complete. TASK-78.4.1 merged to main (2adef2b) before this rule.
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
