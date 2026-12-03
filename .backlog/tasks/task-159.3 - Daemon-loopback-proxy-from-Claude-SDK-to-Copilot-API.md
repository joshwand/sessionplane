---
id: TASK-159.3
title: Daemon loopback proxy from Claude SDK to Copilot API
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-01T20:35:25Z'
updated_date: '2026-12-03T16:46:56Z'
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
- [x] #1 The proxy listens on 127.0.0.1 only, rejects a wrong Host or any Origin header, and rejects requests without a valid per-session credential; credentials are revoked when the runner stops or is replaced
- [x] #2 POST /v1/messages and /v1/messages/count_tokens forward to the configured upstream with model IDs and anthropic-beta values unchanged, through an outbound header allowlist that sends X-GitHub-Api-Version and the SessionPlane User-Agent and never a first-party client identity
- [x] #3 SSE is relayed frame by frame, the trailing data: [DONE] line is dropped, a stream ending without message_stop gets one event: error frame, and usage and copilot_usage are captured per session from the final message_delta
- [x] #4 CAPI-style and plain-text upstream error bodies are converted to Anthropic error envelopes that keep CAPI's message and code
- [x] #5 Unit tests against a fake upstream cover credential rejection, Host/Origin checks, header policy, SSE passthrough including [DONE], error conversion and usage capture
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] Scope narrowed per approved design copilot-claude-transport.md section 9: model ID rewriting and beta filtering dropped (CAPI accepts both as sent); CAPI client, discovery, credentials and /v1/models catalog moved to TASK-159.6.

[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] (agent: Sonnet implementation subagent) Commit 184b414 on task-159.3-copilot-proxy: packages/daemon/src/copilot-proxy.ts + test/copilot-proxy.test.ts (17 tests pass). Daemon tsc -b clean. Full daemon suite has unrelated flaky timeouts (26-39 failures varying per run, in job-supervisor/profile-set-rpc/etc.; none touch the proxy). Not wired into session launch; 401 refresh, discovery, /v1/models left to 159.6.

[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] (Sonnet subagent) Review fixes committed on task-159.3-copilot-proxy: error-frame rules, drain-safe write, body read settling, redirect refusal, query forwarding, response id headers, per-response usage, debug/beta logging, error scrubbing, CR/CRLF SSE framing, shared start(). 31 proxy tests pass; tsc -b clean. Full daemon suite not rerun.

[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] Verification evidence (orchestrator-run)

Intent: a loopback proxy core that forwards Claude SDK Messages traffic to an injected Copilot upstream without exposing the GitHub token. Verdict: all 5 acceptance criteria met by unit tests against a fake upstream; not yet exercised against real CAPI (that is TASK-159.6 / 159.4).

Commits on task-159.3-copilot-proxy: 184b414 (core), 5deaca2 (fixes from an adversarial Sonnet review: no spurious error frame after message_stop or an upstream error frame, no hang on client disconnect, early-close and 413 handling, redirects refused, query string forwarded, retry-after and request ids passed back, usage from message_start plus last message_delta, request-id and beta logging, error-body scrubbing and truncation, bare-CR SSE framing, shared concurrent start).

Tests:
- pnpm exec vitest run test/copilot-proxy.test.ts: 31 passed, 0 failed.
- Full daemon suite on the branch after building dependency packages: Test Files 128 passed, 2 skipped; Tests 1385 passed, 5 skipped, 0 failed.
- Baseline on feature/task-159-copilot-inference: Tests 1354 passed, 5 skipped. 1385 = 1354 + 31 new; no test removed.
- An earlier branch run showed 26 failures (job-supervisor, built-job-lifecycle, daemon-singleton, jobs/managed-jobs RPC); they came from the worktree's dependency packages not being built and disappeared after pnpm -r --filter @sessionplane/daemon... build.
- pnpm exec tsc -b in packages/daemon: clean (agent-reported).

AC mapping: #1 Host/Origin/credential/revocation tests; #2 forwarding, header allowlist, unchanged model and beta tests; #3 SSE [DONE], missing message_stop, CRLF/CR framing, usage tests; #4 error conversion tests; #5 the test file itself.

Not tested: the 413 path (needs a 64MB body). Deviations: listener start/linger lifecycle left to the caller (159.6); error envelopes add an error.code field.

Docs: systemArchitecture.md gains a Copilot inference proxy paragraph marked feature-branch only; copilot-claude-transport.md status and a section 2 Implementation subsection updated.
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
