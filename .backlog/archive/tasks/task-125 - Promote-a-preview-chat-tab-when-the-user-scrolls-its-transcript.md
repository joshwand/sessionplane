---
id: TASK-125
title: Promote a preview chat tab when the user scrolls its transcript
status: To Do
assignee: []
created_date: '2026-10-19 19:36'
updated_date: '2026-10-19 19:41'
labels:
  - bug
  - webview
  - ux
dependencies: []
type: bug
ordinal: 241152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
TASK-41 requirement: a soft-opened (preview) chat tab becomes a normal tab once the user interacts with it. Typing in the composer already promotes it via the keepOpen webview message; scrolling the transcript does not, so a tab the user is reading gets replaced by the next preview open and appears to close spontaneously (see TASK-124).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A user-initiated scroll of the transcript (wheel, touchpad, keyboard, scrollbar drag) in a preview chat tab promotes it to a normal tab without moving focus
- [ ] #2 Programmatic scrolls (initial load, auto-follow of streaming output, jump-to-record) do not promote
- [ ] #3 Promotion is sent at most once per panel, reusing the existing keepOpen message
- [ ] #4 Typing in the composer still promotes, covered by an existing or new test
- [ ] #5 Webview tests cover user scroll promotes and programmatic scroll does not
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-19 19:41
---
executor: claude
session: 64135f35-eeab-422a-9a62-478e2f3279b5
Not doing: user clarified the requirement is pin on typing only, not on scroll. Implementation branch (a838c0b) discarded unmerged.
---
<!-- COMMENTS:END -->
