---
id: TASK-127.4
title: Fetch allow-listed remote images through the extension host
status: Pending Review
assignee:
  - '@claude'
created_date: '2026-11-01 19:56'
updated_date: '2026-11-01 20:04'
labels: []
dependencies: []
parent_task_id: TASK-127
ordinal: 249152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Adding a host to vsagent.remoteImageHosts currently needs the chat tab reopened, because the host list is baked into the webview CSP and changing CSP reloads the webview (losing scroll and composer draft). Instead the extension host fetches images from allow-listed hosts and returns data: URIs, as local images already do. The chat CSP returns to img-src cspSource data:, so setting changes apply immediately and the webview never contacts remote hosts.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Adding a host makes its Markdown images load in an already open chat tab without reloading it
- [x] #2 Removing a host stops its images in open tabs immediately; no remote host appears in any webview CSP
- [x] #3 The host validates every request URL against the current setting, including each redirect target
- [x] #4 Fetches are https only, time-limited, size-capped, and accept only image content types
- [x] #5 Tests cover allowed, blocked, redirect, oversize, wrong-type and setting-change paths
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[bd5796f9-1c95-48c6-97ee-d8e6882b4a66] Commits c6d548c, a1d41dd (host fetch, CSP back to cspSource data:, webview routing) and 9c493cc (review fixes: 4-fetch global queue with cancellation for closed panels, refuse non-default ports and URL credentials on every hop, reject IP-literal and localhost entries, allowlist check before cache and for percent-encoded hrefs, panel-level fetchImage tests). Merged as 8a9aeba. Verified on main: pnpm -r build clean, webview 58 files / 1077 tests, extension 43 files / 664 tests; chat CSP img-src is cspSource data:. Docs: chat-markdown-media.md remote section, systemArchitecture.md. Remaining: live VS Code check; proxy support of the extension host's patched fetch unconfirmed.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-01 20:04
---
executor: claude
session: bd5796f9-1c95-48c6-97ee-d8e6882b4a66
delegated implementation in worktree branch worktree-agent-afc56370469be9eab
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[bd5796f9-1c95-48c6-97ee-d8e6882b4a66] Allow-listed remote images are fetched by the extension host and delivered as data: URIs, so adding or removing a host applies to open chat tabs immediately without reloading them, and the webview never contacts remote hosts. Unit verified; live check and proxy check pending.
<!-- SECTION:FINAL_SUMMARY:END -->
