---
id: TASK-127.3
title: Load remote Markdown images from a user host allowlist
status: To Do
assignee: []
created_date: '2026-11-01 16:49'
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
- [ ] #1 A setting holds the remote image host allowlist, empty by default
- [ ] #2 Images from allow-listed hosts render; CSP img-src includes only those hosts
- [ ] #3 Images from other hosts are never requested and show alt text with the URL
- [ ] #4 Changing the setting takes effect without reloading VS Code
- [ ] #5 Tests cover the CSP string and the allowed and blocked rendering paths
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
