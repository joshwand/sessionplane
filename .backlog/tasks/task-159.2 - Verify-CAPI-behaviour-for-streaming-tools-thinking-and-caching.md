---
id: TASK-159.2
title: Verify CAPI behaviour for streaming, tools, thinking and caching
status: Done
assignee:
  - '@claude'
created_date: '2026-12-01T20:35:11Z'
updated_date: '2026-12-03T16:30:35Z'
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
- [x] #1 Results record whether streaming SSE, tool use, extended thinking, prompt caching (cache_control) and image input work through CAPI /v1/messages
- [x] #2 Results record whether dashed model IDs and unfiltered anthropic-beta headers are accepted or rejected, with the error bodies
- [x] #3 Results record the pricing unit relationship between copilot_usage nano-AIU and Copilot AI credits
- [x] #4 The reference doc is updated with the results
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] (Copied from the probe worktree, where the probe agent wrote them by mistake.) agent: Claude Code subagent (Sonnet) for the parent session. Probe committed 6be5a92 on branch task-159.2-capi-probe (spikes/copilot-capi/probe.mjs, FINDINGS.md, results.json). Streaming, tools, caching, images, count_tokens work; budget thinking works on haiku-4.5 only (haiku-5.5 needs adaptive); dashed and dotted model IDs both accepted; all anthropic-beta values accepted including a bogus one (betas gate body fields like context_management). 1 AIU = 1e9 nano-AIU = 1 GitHub AI Credit = $0.01 (docs plus matching API rates). 43 script requests. Unverified: Sonnet/Opus/Fable, combined features, rate limits, business plans.

[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] Follow-up checks added to the probe and FINDINGS.md (8d71d0d): system string ok; X-GitHub-Api-Version required, intent headers optional; claude-haiku-4-5 accepted, other Claude Code default IDs rejected with 400 codes. 57 script requests total.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-12-03T16:14:32Z

---

executor: claude
session: 6d5b6303-e3d9-43ea-923c-f6cf01f0a64a
starting: user authorised agent use of their gh token (2026-12-03); delegating CAPI probe to a Sonnet agent in worktree .claude/worktrees/task-159-2 (branch task-159.2-capi-probe off the feature branch)

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] Probe script spikes/copilot-capi/probe.mjs with FINDINGS.md and results.json (commits 6be5a92, 8d71d0d; merged into feature/task-159-copilot-inference as eceb38e). Tested on claude-haiku-4.5 and 5.5, 57 requests, about 0.2 credits: streaming, tools, images, cache_control, count_tokens, string system all work; dashed and dotted IDs accepted; no anthropic-beta rejected; budget_tokens thinking rejected on haiku-5.5 (adaptive required); X-GitHub-Api-Version required; Claude Code default Sonnet/Opus IDs rejected; 1e9 nano-AIU = 1 credit = 0.01 USD. Reference doc _memory/knowledgeBase/reference/github-copilot.md updated (commits 3b1aa93, 8c48bd4); results folded into the approved design. systemArchitecture.md not affected (spike only). Unverified: Sonnet/Opus/Fable, business plans, 403/429 bodies, streaming combined with tools or thinking; moved to the TASK-159.4 live test.
<!-- SECTION:FINAL_SUMMARY:END -->
