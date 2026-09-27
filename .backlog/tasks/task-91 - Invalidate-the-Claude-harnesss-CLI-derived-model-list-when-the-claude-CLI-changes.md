---
id: TASK-91
title: >-
  Invalidate the Claude harness's CLI-derived model list when the claude CLI
  changes
status: To Do
assignee: []
created_date: '2026-09-27 02:49'
updated_date: '2026-09-27 02:58'
labels:
  - models
  - claude
  - daemon
  - bug
dependencies: []
ordinal: 188152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The Claude Agent SDK's model list for a running session comes from the user's installed claude CLI (see findClaudeExecutable() in packages/daemon/src/runners/claude-sdk.ts, ~lines 137-160, which resolves and pins pathToClaudeCodeExecutable via command -v claude specifically to track the CLI the user runs). That list is captured once and cached at three separate points with no invalidation trigger: ClaudeSdkRunner.modelListCache (packages/daemon/src/runners/claude-sdk.ts:219, populated at :522 from queryHandle.supportedModels()), the daemon's own listModels() fallback cache (packages/daemon/src/server.ts:2936-2958), and the module-level resolvedClaudePath memoisation of command -v claude (claude-sdk.ts:143). Updating the claude CLI under a running daemon therefore leaves stale model IDs in the picker until a brand-new runner happens to start; this was observed directly when claude-opus-5-5 was missing from the vsagent model picker after a CLI update and only appeared once a fresh runner started. This task is distinct from TASK-90: TASK-90 adds live discovery for the provider-profile catalogs (Anthropic API, OpenRouter, Z.ai, other OpenAI-compatible servers, Ollama), which are a separate static-catalog problem; this task is about invalidating the Claude harness's own CLI-derived list, which already reflects the installed CLI's real capabilities but never notices when that CLI changes.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A CLI update (new binary, moved path, or changed reported version) is picked up by the running daemon without requiring a daemon restart
- [ ] #2 Invalidation is triggered automatically by detecting a change in the resolved claude binary (its mtime and/or its reported version), checked before serving a cached model list, plus a user-visible manual refresh action as an escape hatch for anything the automatic check misses; the implementation documents what it built
- [ ] #3 ClaudeSdkRunner.modelListCache, the daemon's listModels() fallback cache, and the resolvedClaudePath memoisation are all invalidated together under the chosen trigger, not just one of the three
- [ ] #4 A user-visible action exists to force an immediate model-list refresh without restarting the daemon
- [ ] #5 The existing fallback behavior is preserved: a dead or busy runner still falls back to the last known good model list rather than surfacing an empty list or error
- [ ] #6 Unit tests cover a stale-then-refreshed model list across an invalidation event, and cover resolvedClaudePath re-resolving after the claude CLI moves or changes
- [ ] #7 _memory/knowledgeBase/designs/ and _memory/basicTruths/systemArchitecture.md are reconciled if component responsibilities change, or the task notes state why no update is needed
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[8e4c1148-460e-4488-a78e-e61c4cc84bec] Created after correcting a false premise in TASK-90 (which had wrongly attributed this staleness to the pinned @anthropic-ai/claude-agent-sdk npm dependency). Verified the true mechanism by reading claude-sdk.ts and server.ts directly: the model list is CLI-derived and cached at three separate, never-invalidated points.

[8e4c1148-460e-4488-a78e-e61c4cc84bec] Decision recorded for acceptance criterion #2: the user chose automatic invalidation via detecting a change in the resolved claude binary (mtime and/or reported version), checked before serving a cached model list, invalidating all three cache sites (ClaudeSdkRunner.modelListCache, listModels() fallback cache, resolvedClaudePath memoisation) together, plus a user-visible manual refresh action as an escape hatch. Rationale: this self-heals the observed staleness with no polling and no arbitrary staleness window, and the manual action covers any case the automatic detection misses. Criterion #2 reworded from an open evaluation among TTL/mtime-or-version/manual-refresh to the decided approach; the requirement that the implementation documents what it built is preserved. No implementation performed; status unchanged.
<!-- SECTION:NOTES:END -->
