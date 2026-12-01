---
id: TASK-160.1
title: 'Spike: drive the Copilot SDK headless from Node'
status: Done
assignee:
  - '@claude'
created_date: '2026-12-01T20:35:50Z'
updated_date: '2026-12-01T21:18:51Z'
labels:
  - copilot
  - spike
dependencies: []
references:
  - _memory/knowledgeBase/reference/github-copilot.md
parent_task_id: TASK-160
ordinal: 301152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The Copilot SDK docs leave gaps that decide the runner and feed design: how history reads back after resume, whether permission requests can be held for a remote client, how the 30-minute idle cleanup interacts with SessionPlane's own idle release, and how auth and models are discovered. A throwaway script answers these against a real account before design.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Findings record the current npm package name and version, and how the runtime is hosted (in-process, stdio child or TCP server)
- [x] #2 Findings record the event sequence for a turn with a tool call and a permission request, and whether a permission can stay pending until answered
- [x] #3 Findings record how a session is resumed after the process restarts and what history getMessages returns, including tool events
- [x] #4 Findings record auth options usable from the daemon and how the model list is obtained
- [x] #5 Findings compare the SDK with Copilot CLI over ACP for these points, and are saved under spikes/ with the reference doc updated
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[321db12a-5262-4555-9b1f-dfcc05a218e5] Spike run by a delegated Sonnet agent on branch worktree-agent-a9602e7179fcb80eb (scripts c088cdf; branch was based on 785aaba, before this task existed, so the agent could not log here). The subagent Write tool refused FINDINGS.md, so the orchestrator wrote spikes/copilot-sdk/FINDINGS.md from its report (2f31602). Orchestrator reran the deny (35 s hold) and abort scenarios and saw the reported event sequences. All criteria answered except criterion 5 (ACP), which is from docs only because no Copilot CLI is installed. Reference doc updated on main. Branch not yet merged; awaiting user approval.

[321db12a-5262-4555-9b1f-dfcc05a218e5] Documentation check: no architecture or design change, since the spike added no product code; systemArchitecture.md and designs/ need no update. Facts went to _memory/knowledgeBase/reference/github-copilot.md (8860720). Criterion 5 accepted by the user with the ACP comparison from documentation only. FINDINGS.md lives on the unmerged branch worktree-agent-a9602e7179fcb80eb (2f31602); the user deferred the merge.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-12-01T21:08:21Z

---

executor: claude
session: 321db12a-5262-4555-9b1f-dfcc05a218e5
starting: delegating the Copilot SDK spike to a Sonnet agent in a worktree

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[321db12a-5262-4555-9b1f-dfcc05a218e5] The Copilot SDK (@github/copilot-sdk 1.0.34, bundled native runtime, MIT) is a workable base for a Copilot runner. Verified against a real account: stdio, TCP, URI and in-process hosting; full event sequence for a tool call with a permission request; holdable async permission handler (35 s); deny and abort semantics; resume after restart with tool and permission history from getEvents(); live second-client attach over TCP; default gh-cli auth; listModels() with Claude models and prices. The orchestrator reran deny and abort to confirm. Copilot CLI over ACP was compared from docs only (no CLI installed). Gaps for TASK-160.2: Copilot history feed and item adapters, permission kind normalisation, no permission-mode equivalent, unverified error events, attachments, long holds and non-default auth. Findings: spikes/copilot-sdk/FINDINGS.md on branch worktree-agent-a9602e7179fcb80eb (not yet merged).
<!-- SECTION:FINAL_SUMMARY:END -->
