---
id: TASK-78.4.3
title: >-
  Screenshot pipeline: script the chat, permission, settings and background-dock
  shots
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-01T21:01:05Z'
updated_date: '2026-12-01T21:42:06Z'
labels: []
dependencies:
  - TASK-78.4.2
parent_task_id: TASK-78.4
ordinal: 305152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Covers the remaining README shots. By default the shots render cached sessions; a flag re-records live content when a live-only state (permission card, streaming) cannot be reproduced from cache.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Scripted shots exist for a chat showing tool calls and a diff, a permission card, the settings editor, and the background-work dock, each cropped to the relevant panel
- [ ] #2 A default run spends no API money; a live flag re-records the shots that need a live session
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
- [ ] #3 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[bd367283-2052-4d8e-860e-cea2082be935] Slice 1 by subagent on worktree-agent-a2749d498a1c07228 (4ed0cc8, c15ef86): capture.mjs runs named STEPS (sidebar, chat, settings) in one launch, --only and --skip-build flags, sidebar sash dragged 300->520px, Copilot secondary sidebar and toasts dismissed in setup. Orchestrator verified: 14/14 scripts/screenshots tests pass; reviewed sidebar.png (titles untruncated), chat.png (word-stats session, Read rows + expanded wordstats.py diff), settings.png (built-in provider defaults, nothing personal); no scratch processes left. Finding: cached sessions render tool rows and diffs like live ones, so default runs stay free. Side finding: chat webview drops angle-bracket text in prompts ("done <number>" renders as "done "). Remaining: permission card, background dock, live flag. Not yet merged into task-78.4-screenshots.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-12-01T21:34:55Z

---

executor: claude
session: bd367283-2052-4d8e-860e-cea2082be935
starting: first slice (wider sidebar, chat with tool calls and diff, settings editor) via a Sonnet worktree agent; permission card and background dock follow as a second slice

---
<!-- COMMENTS:END -->
