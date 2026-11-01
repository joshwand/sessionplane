---
id: TASK-127.3
title: Load remote Markdown images from a user host allowlist
status: Pending Review
assignee:
  - '@claude'
created_date: '2026-11-01 16:49'
updated_date: '2026-11-01 19:56'
labels: []
dependencies: []
parent_task_id: TASK-127
ordinal: 248152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Remote http(s) Markdown images load only when their host is on a user-maintained allowlist setting (default empty). The webview CSP img-src admits exactly the allow-listed hosts. Other remote images show alt text and the URL as a link, never fetched.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A setting holds the remote image host allowlist, empty by default
- [x] #2 Images from allow-listed hosts render; CSP img-src includes only those hosts
- [x] #3 Images from other hosts are never requested and show alt text with the URL
- [ ] #4 Changing the setting takes effect without reloading VS Code
- [x] #5 Tests cover the CSP string and the allowed and blocked rendering paths
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[bd5796f9-1c95-48c6-97ee-d8e6882b4a66] Commits 8e91ea1 (setting, validation, chat-panel CSP, webview matching) and f4e2c68 (review fixes: host-list listener at module load so the first list is not lost, per-panel CSP/setting intersection, srcset stripped everywhere and <source> removed, *.tld wildcards rejected, trust warning in setting description). Merged as 09ba49c. Verified on main: pnpm -r build clean, webview 58 files / 1073 tests, extension 42 files / 647 tests. AC4 partly met: removals take effect without reload, additions need the chat tab reopened because the CSP is fixed at webview creation. The early-list test must remain first in markdown-images.test.tsx (module-level listener state). Docs: chat-markdown-media.md remote section, systemArchitecture.md. Remaining: live VS Code check; user decision on reload-on-add.

[bd5796f9-1c95-48c6-97ee-d8e6882b4a66] User asked that adding a host not lose tab state; superseded the CSP-at-creation approach with TASK-127.4 (host-side fetch).
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-01 17:23
---
executor: claude
session: bd5796f9-1c95-48c6-97ee-d8e6882b4a66
delegated implementation in worktree branch worktree-agent-abec43ebbeb00804d
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[bd5796f9-1c95-48c6-97ee-d8e6882b4a66] Remote https Markdown images load only from hosts in the machine-scoped vsagent.remoteImageHosts setting; the chat panel CSP admits exactly those hosts. Others stay links. Host removals apply at once; additions apply to newly opened tabs. Unit verified; live check pending.
<!-- SECTION:FINAL_SUMMARY:END -->
