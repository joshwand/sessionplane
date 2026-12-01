---
id: TASK-78.4.3
title: >-
  Screenshot pipeline: script the chat, permission, settings and background-dock
  shots
status: Done
assignee:
  - '@claude'
created_date: '2026-12-01T21:01:05Z'
updated_date: '2026-12-01T22:24:11Z'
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
- [x] #1 A default run spends no API money; a live flag re-records the shots that need a live session
- [x] #2 Scripted shots exist for a chat showing tool calls and a diff, a permission card, and the settings editor, each cropped to the relevant panel (background-work dock dropped by user decision)
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
- [ ] #3 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[bd367283-2052-4d8e-860e-cea2082be935] Slice 1 by subagent on worktree-agent-a2749d498a1c07228 (4ed0cc8, c15ef86): capture.mjs runs named STEPS (sidebar, chat, settings) in one launch, --only and --skip-build flags, sidebar sash dragged 300->520px, Copilot secondary sidebar and toasts dismissed in setup. Orchestrator verified: 14/14 scripts/screenshots tests pass; reviewed sidebar.png (titles untruncated), chat.png (word-stats session, Read rows + expanded wordstats.py diff), settings.png (built-in provider defaults, nothing personal); no scratch processes left. Finding: cached sessions render tool rows and diffs like live ones, so default runs stay free. Side finding: chat webview drops angle-bracket text in prompts ("done <number>" renders as "done "). Remaining: permission card, background dock, live flag. Not yet merged into task-78.4-screenshots.

[bd367283-2052-4d8e-860e-cea2082be935] Slice 2 by subagent on worktree-agent-ac48683a3dc2bf918 (903bdd5, b7a6ffc): --live flag (key passed only when live; screenshots:capture:live uses --env-file), live steps permission and dock write to out/.pending, promoted only after a privacy scan, then live session files are deleted; plugins/ cache exempt from the live scan because it lists a third-party repo URL containing the username substring. Orchestrator verified: 18/18 tests; permission.png shows the Bash permission card with Allow/Deny; default run skips live steps, makes no API calls, sidebar still shows 7 demo sessions. Blocked: dock never appears for agent-started background Bash (sleep 300, run_in_background) or a background subagent, although the design (m3-detached-work.md section 10) says running background subagents and tool runs belong in the dock. Possible product bug; awaiting user decision. Not merged.

[bd367283-2052-4d8e-860e-cea2082be935] Dock step removed on task-78.4-screenshots (fe17415) per user decision. Verified a default run from the integration branch: sidebar, chat, settings saved, no API key passed, scratch daemon stopped, real daemon PID unchanged, no scratch processes left; 18/18 tests. Docs: repoStructure.md updated for --live; systemArchitecture.md unchanged (dev tooling).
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

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[bd367283-2052-4d8e-860e-cea2082be935] capture.mjs runs named steps in one scratch VS Code launch: sidebar (widened to 520px), chat (cached word-stats session with tool rows and an expanded diff), settings, and with --live (pnpm screenshots:capture:live) a real haiku session's Bash permission card. Live shots are promoted only after a privacy scan, and live session files are deleted afterwards so the cached demo set stays at 7 sessions. Default runs make no API calls. Dock shot dropped by user decision. Merged into task-78.4-screenshots (30bd0cd, bd535c7, fe17415).
<!-- SECTION:FINAL_SUMMARY:END -->
