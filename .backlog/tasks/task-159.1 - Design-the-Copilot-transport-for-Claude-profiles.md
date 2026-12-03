---
id: TASK-159.1
title: Design the Copilot transport for Claude profiles
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-01T20:35:09Z'
updated_date: '2026-12-03T16:24:14Z'
labels:
  - copilot
  - design
dependencies: []
references:
  - _memory/knowledgeBase/reference/github-copilot.md
parent_task_id: TASK-159
ordinal: 295152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The implementation subtasks need one agreed design before code: how the daemon proxies Claude SDK traffic to CAPI, where the GitHub token comes from and how it refreshes, how SessionPlane identifies itself, and how the at-your-own-risk status is presented. VS Code's agent host is the reference implementation (MIT source, commit in the reference doc).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A design in _memory/knowledgeBase/designs/ covers the loopback proxy (auth between SDK and proxy, base URL discovery, model ID mapping, beta-header policy, count_tokens, streaming and error handling)
- [x] #2 The design chooses the token source (gh CLI, VS Code GitHub auth, or both), refresh behaviour, and how credentials reach the daemon without being written to disk
- [x] #3 The design specifies an honest client identity and never impersonates a first-party client
- [x] #4 The design states how the user opts in and is told the endpoint is undocumented
- [x] #5 The design lists the remaining subtasks with any changes to their scope, and the user approves it
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] Drafted _memory/knowledgeBase/designs/copilot-claude-transport.md (status proposed, awaiting user approval) and indexed it in designs/README.md. Not committed.
Decisions: daemon-owned loopback proxy on 127.0.0.1 (random port, Host/Origin checks); per-session random 256-bit credential as ANTHROPIC_AUTH_TOKEN, revoked on runner stop/replace; CAPI base URL from copilot_internal/user, cached 30 min by token hash, dropped on token change or 401/403; model IDs mapped through a table built from the CAPI catalog (no regex guessing); string system -> block array; anthropic-beta allowlist of dated families; count_tokens forwarded if CAPI serves it, else 501 (no local estimate); SSE relayed frame by frame with message_start model rewrite and copilot_usage capture; 401 -> refresh token, one retry if it changed, else clear auth error; 403 no retry; 429/5xx passed through. Token source: setting sessionplane.copilotInference.tokenSource, default VS Code GitHub sign-in (read:user, user:email), gh CLI as explicit alternative, no automatic fallback; token pushed to daemon memory via new RPC, never on disk, never in SDK env, SecretStorage unused. Identity: User-Agent SessionPlane/<ver> (claude-agent-sdk/<ver>); never Copilot-Integration-Id, Editor-Version or vscode/copilot UA. Opt-in: machine-scoped sessionplane.copilotInference.enabled + daemon env flag, preset "GitHub Copilot (unofficial)" only in trusted workspaces, versioned modal risk notice, persistent labelling. Relationship to TASK-160 stated (separate features; shared AIC units, status vocabulary, reusable GitHub credential holder).
Proposed scope changes: add probe questions to 159.2; narrow 159.3 to proxy core; new 159.6 for CAPI client, credential holder, RPCs, flag and launch wiring; 159.4 adds settings, notice, labelling, docs; 159.5 adds discover adapter, usage protocol field, ModelChoice disabled field. Not created yet: needs user approval.
Open questions for user: default token source; per-session account pinning; Copilot profile as quota-fallback target. Probe-dependent questions listed in design section 8.

[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] Revised copilot-claude-transport.md with the TASK-159.2 probe and follow-up results (status still proposed, not committed). Changed decisions: no model ID rewriting (CAPI accepts dashed/dotted/dated, reports dashed); no system conversion (string accepted); forward all anthropic-beta values with an empty named denylist as the remedy (stripping a beta while its body field stays causes a 400); count_tokens forwarded; proxy drops CAPI's trailing data: [DONE] line and treats an end without message_stop as truncation; usage read from the final message_delta; X-GitHub-Api-Version required, intent headers dropped; CAPI-shape 400 bodies converted to Anthropic envelopes keeping the code. Default models steered through the SDK env (ANTHROPIC_DEFAULT_{OPUS,SONNET,HAIKU}_MODEL, ANTHROPIC_SMALL_FAST_MODEL) from the CAPI catalog, never by proxy rewriting; integrator-gated models (claude-opus-4-5) unavailable since no Copilot-Integration-Id is sent. ModelPricing can be filled at $0.01 per credit. Facts table marked [V]; open questions cut to 403/429 bodies, streaming with tools/thinking, Claude Code thinking style per model, integrator gating in /models, plus 4 user questions (token source, account pinning, fallback target, Haiku-less small fast model). Subtasks: 159.2 effectively done; 159.3 drops ID mapping and beta filtering; proposed 159.6 gains default-model env.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-12-03T16:13:05Z

---

executor: claude
session: 6d5b6303-e3d9-43ea-923c-f6cf01f0a64a
starting: delegating design draft to an Opus planning agent in the main checkout

---

created: 2026-12-03T16:24:13Z

---

User approved the design on 2026-12-03: VS Code sign-in default with gh as explicit alternative and no fallback; sessions follow the current account; Copilot excluded as quota-fallback target; primary model used for background requests when no Haiku is enabled; subtask scope changes applied (TASK-159.3 narrowed, TASK-159.6 created, 159.4 and 159.5 widened).

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] Approved design at _memory/knowledgeBase/designs/copilot-claude-transport.md (indexed in designs/README.md): daemon loopback proxy with per-session credentials, CAPI discovery and caching, model IDs and betas forwarded unchanged (probe-verified), count_tokens forwarded, default-model env vars from the CAPI catalog, in-memory GitHub token from VS Code sign-in or gh, honest SessionPlane identity, opt-in setting plus versioned risk notice. systemArchitecture.md not updated: no code exists yet; the implementation subtasks update it when the proxy and transport land. Subtasks rescoped per section 9.
<!-- SECTION:FINAL_SUMMARY:END -->
