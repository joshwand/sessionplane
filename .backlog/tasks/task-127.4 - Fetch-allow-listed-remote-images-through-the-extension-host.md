---
id: TASK-127.4
title: Fetch allow-listed remote images through the extension host
status: In Progress
assignee:
  - '@claude'
created_date: '2026-11-01 19:56'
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
- [ ] #1 Adding a host makes its Markdown images load in an already open chat tab without reloading it
- [ ] #2 Removing a host stops its images in open tabs immediately; no remote host appears in any webview CSP
- [ ] #3 The host validates every request URL against the current setting, including each redirect target
- [ ] #4 Fetches are https only, time-limited, size-capped, and accept only image content types
- [ ] #5 Tests cover allowed, blocked, redirect, oversize, wrong-type and setting-change paths
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
