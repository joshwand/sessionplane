---
id: TASK-159.3
title: Daemon loopback proxy from Claude SDK to Copilot API
status: To Do
assignee: []
created_date: '2026-12-01T20:35:25Z'
labels:
  - copilot
  - daemon
dependencies:
  - TASK-159.1
  - TASK-159.2
references:
  - _memory/knowledgeBase/reference/github-copilot.md
parent_task_id: TASK-159
ordinal: 297152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Claude Code sends Anthropic-format requests to ANTHROPIC_BASE_URL; CAPI needs dotted model IDs, a filtered beta header set and the GitHub token, which must not reach the SDK process. A daemon-owned loopback proxy does that translation, following the approved design.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The proxy listens on loopback only and rejects requests without the per-session credential
- [ ] #2 POST /v1/messages forwards to the discovered CAPI base URL with model ID rewriting in both directions, streaming and non-streaming
- [ ] #3 GET /v1/models returns Messages-capable Claude models from CAPI in SDK form; count_tokens behaves as the design specifies
- [ ] #4 Upstream 401/403 invalidate the cached base URL and surface a clear auth error to the session
- [ ] #5 Unit tests cover ID mapping, beta filtering, auth rejection and SSE passthrough against a fake upstream
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
