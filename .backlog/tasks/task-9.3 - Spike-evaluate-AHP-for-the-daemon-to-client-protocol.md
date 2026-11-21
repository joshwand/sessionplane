---
id: TASK-9.3
title: 'Spike: evaluate AHP for the daemon-to-client protocol'
status: Done
assignee:
  - '@claude'
created_date: '2026-10-04 05:28'
updated_date: '2026-11-21 09:41'
labels:
  - lifecycle
  - spike
  - design
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
parent_task_id: TASK-9
ordinal: 229152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Decision 6.9 item 7: bounded evaluation of Microsoft's Agent Host Protocol (https://microsoft.github.io/agent-host-protocol/) as a replacement for vsagent's WebSocket JSON-RPC between daemon and clients. No adoption commitment; supervisor work does not wait on it.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Maps AHP snapshot, fromSeq replay and confirmation state onto vsagent sessions, feeds and permissions, listing gaps
- [x] #2 Assesses the TypeScript SDK's maturity and AHP's existing Claude and Codex adapters against vsagent's runners
- [x] #3 Assesses overlap between VS Code's built-in agent host and vsagent's purpose
- [x] #4 Recommendation recorded in agent-lifecycle.md section 6.9 for review
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] Spike read done; findings reported to parent (not committed).

[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] Spike complete. Recommendation (partial alignment, no adoption) recorded in agent-lifecycle.md section 6.9 item 7, awaiting user review. Sources: AHP spec docs/specification, clients/typescript, vscode src/vs/platform/agentHost/node. Not read: SDK internals, reducers.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-21: owner accepted the recommendation (partial alignment, no adoption). Docs: recommendation lives in agent-lifecycle.md section 6.9 item 7; no other design or architecture change needed for a docs-only spike.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-04 05:39
---
executor: claude
session: 925043ea-f30c-4ceb-90e8-3dc0cf1171c5 (subagent)
starting: evaluate AHP
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Spike on adopting AHP for the daemon-to-client protocol. Recommendation: partial alignment, no adoption, recorded in _memory/knowledgeBase/designs/agent-lifecycle.md section 6.9 item 7. Sources read: AHP spec, TypeScript client, vscode agentHost. Not read: SDK internals, reducers. Accepted by the owner.
<!-- SECTION:FINAL_SUMMARY:END -->
