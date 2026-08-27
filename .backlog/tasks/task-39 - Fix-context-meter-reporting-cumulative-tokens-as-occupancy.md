---
id: TASK-39
title: Fix context meter reporting cumulative tokens as occupancy
status: To Do
assignee: []
created_date: '2026-08-27 20:02'
labels:
  - context
  - daemon
  - webview
dependencies: []
references:
  - packages/daemon/src/runners/claude-sdk.ts
  - packages/webview/src/ComposerToolbar.tsx
type: bug
ordinal: 59000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The live context meter can display an impossible value where used tokens exceed the model context window. Observed by Alex on 2026-08-27: 1209k / 258k. The daemon currently maps Claude SDK getContextUsage().totalTokens directly to ContextUsage.usedTokens, while the UI labels it as current context occupancy and permits numerator > denominator. Determine the SDK field semantics and report honest current occupancy; if occupancy is unavailable, change the UI wording/shape so cumulative usage is not presented as resident context.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The meter does not present cumulative token accounting as current context occupancy
- [ ] #2 A reported numerator cannot misleadingly exceed its context-window denominator
- [ ] #3 Tests cover the observed used-tokens-greater-than-window case and the chosen unavailable-data behavior
<!-- AC:END -->
