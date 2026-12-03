---
id: TASK-159.2
title: Verify CAPI behaviour for streaming, tools, thinking and caching
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-01T20:35:11Z'
updated_date: '2026-12-03T16:14:32Z'
labels:
  - copilot
  - spike
dependencies: []
references:
  - _memory/knowledgeBase/reference/github-copilot.md
parent_task_id: TASK-159
ordinal: 296152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The 2026-12-01 probe only sent one non-streaming request. Before the proxy is built we need to know which Claude Code features CAPI supports unchanged, since the proxy design depends on it. The orchestrator could not run this probe itself (the permission checker refused agent use of the user's gh token), so it is run by the user or with explicit permission.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Results record whether streaming SSE, tool use, extended thinking, prompt caching (cache_control) and image input work through CAPI /v1/messages
- [ ] #2 Results record whether dashed model IDs and unfiltered anthropic-beta headers are accepted or rejected, with the error bodies
- [ ] #3 Results record the pricing unit relationship between copilot_usage nano-AIU and Copilot AI credits
- [ ] #4 The reference doc is updated with the results
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-12-03T16:14:32Z

---

executor: claude
session: 6d5b6303-e3d9-43ea-923c-f6cf01f0a64a
starting: user authorised agent use of their gh token (2026-12-03); delegating CAPI probe to a Sonnet agent in worktree .claude/worktrees/task-159-2 (branch task-159.2-capi-probe off the feature branch)

---
<!-- COMMENTS:END -->
