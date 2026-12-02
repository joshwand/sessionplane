---
id: TASK-78.4.4
title: >-
  Screenshot pipeline: optimize, privacy-check, embed in README and document
  regeneration
status: Done
assignee:
  - '@claude'
created_date: '2026-12-01T21:01:07Z'
updated_date: '2026-12-02T04:18:25Z'
labels: []
dependencies:
  - TASK-78.4.3
parent_task_id: TASK-78.4
ordinal: 306152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Finishes the pipeline so a UI change can be followed by one command that refreshes the README images safely.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Images are size-optimized and written to docs/images/
- [x] #2 The run fails if captured page text contains the real home path, username or an API key prefix
- [x] #3 A short doc explains how to regenerate screenshots, with and without live re-recording
- [x] #4 The README embeds the full-window hero image with alt text (other shots kept in docs/images for user docs, by user decision)
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
- [ ] #3 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[bd367283-2052-4d8e-860e-cea2082be935] Subagent on worktree-agent-a7b7928142187bbe4 (c417bf4, ac443d8): sharp palette-PNG publish stage (optimize.mjs) writes docs/images/{sidebar,chat,settings,permission}.png (about 70% smaller, 14-28 KB each); page-text privacy scan of workbench and every webview frame before each shot; README embeds with alt text; docs/screenshots.md linked from CONTRIBUTING.md. Orchestrator follow-up (613d569): parser now ignores pnpm's bare -- (pnpm screenshots:capture:live -- --only permission failed with Unknown argument); ran that live path end to end: live shot pending, privacy scan passed, live session removed (7 demo sessions remain), all four images published, real daemon untouched, no scratch processes left; doc cost line uses the measured $0.013. 22/22 tests. Viewed published chat.png and permission.png: crisp. Awaiting approval to merge into task-78.4-screenshots.

[bd367283-2052-4d8e-860e-cea2082be935] User review: images look fuzzy, and the README needs a full-window hero shot at the top with the sidebar and a chat. Diagnosis: shots captured at 1x (chat.png 864x833) on a Retina display, plus 256-colour palette quantization. Subagent started building on worktree-agent-a7b7928142187bbe4: 2x capture via --force-device-scale-factor=2, compare palette vs lossless, README img width attributes, new hero step, re-record the live permission shot at 2x.

[bd367283-2052-4d8e-860e-cea2082be935] Subagent commit 2380f27 on worktree-agent-acb200b9e5fc97694 (built on a7b79281 branch): 2x capture (the --force-device-scale-factor=2 flag needed BrowserWindow.setContentSize instead of page.setViewportSize), lossless publish chosen after comparing palette q90 63 KB / palette q100 86 KB / lossless 148 KB for chat.png, README <img width> embeds, new hero step (full window, sidebar + word-stats chat with expanded diff) under the tagline, live permission re-recorded at 2x (fixed a stale project-picker step). Orchestrator verified: 22/22 tests, viewed hero.png, no scratch processes left. Awaiting user review of images.

[bd367283-2052-4d8e-860e-cea2082be935] Merged to main in 43fd6b4 via task-78.4-screenshots after merging main into it: pnpm -r build passed, pnpm -r test passed (protocol 85, session-view 75, transcript 259, webview 1195, daemon 1354 + 5 skipped, extension 770), scripts/screenshots 22/22. Docs: repoStructure.md updated (2x capture, page-text scan, optimize.mjs, docs/images, docs/screenshots.md); systemArchitecture.md unchanged (dev tooling).
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-12-01T23:08:38Z

---

executor: claude
session: bd367283-2052-4d8e-860e-cea2082be935
starting: delegating optimize, page-text privacy check, docs/images, README embeds and regeneration doc to a Sonnet worktree agent

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[bd367283-2052-4d8e-860e-cea2082be935] Screenshot publishing: 2x capture, page-text privacy scan before each shot, lossless sharp copies in docs/images (hero, sidebar, chat, settings, permission), a hero full-window shot as the only README image, docs/screenshots.md for regeneration. Fixed pnpm's -- separator and a stale live project-picker step. Verified by real default and live runs, viewed images, and the full workspace build and test suite. Image compression: lossless chosen after palette quantization looked fuzzy.
<!-- SECTION:FINAL_SUMMARY:END -->
