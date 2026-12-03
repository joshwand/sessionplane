---
id: TASK-159.3
title: Daemon loopback proxy from Claude SDK to Copilot API
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-01T20:35:25Z'
updated_date: '2026-12-03T16:26:19Z'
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
- [ ] #1 The proxy listens on 127.0.0.1 only, rejects a wrong Host or any Origin header, and rejects requests without a valid per-session credential; credentials are revoked when the runner stops or is replaced
- [ ] #2 POST /v1/messages and /v1/messages/count_tokens forward to the configured upstream with model IDs and anthropic-beta values unchanged, through an outbound header allowlist that sends X-GitHub-Api-Version and the SessionPlane User-Agent and never a first-party client identity
- [ ] #3 SSE is relayed frame by frame, the trailing data: [DONE] line is dropped, a stream ending without message_stop gets one event: error frame, and usage and copilot_usage are captured per session from the final message_delta
- [ ] #4 CAPI-style and plain-text upstream error bodies are converted to Anthropic error envelopes that keep CAPI's message and code
- [ ] #5 Unit tests against a fake upstream cover credential rejection, Host/Origin checks, header policy, SSE passthrough including [DONE], error conversion and usage capture
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] Scope narrowed per approved design copilot-claude-transport.md section 9: model ID rewriting and beta filtering dropped (CAPI accepts both as sent); CAPI client, discovery, credentials and /v1/models catalog moved to TASK-159.6.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-12-03T16:26:19Z

---

executor: claude
session: 6d5b6303-e3d9-43ea-923c-f6cf01f0a64a
starting: delegating proxy core to a Sonnet agent in worktree .claude/worktrees/task-159-3 (branch task-159.3-copilot-proxy off the feature branch)

---
<!-- COMMENTS:END -->
