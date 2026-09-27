---
id: TASK-89
title: Discover provider model IDs from services in settings
status: To Do
assignee: []
created_date: '2026-09-21 21:47'
labels:
  - settings
  - providers
dependencies: []
references:
  - _memory/knowledgeBase/designs/custom-settings-window.md
  - packages/protocol/src/provider-presets.ts
  - 'https://platform.claude.com/docs/en/api/models/list'
  - >-
    https://openrouter.ai/docs/api/api-reference/models/list-all-models-and-their-properties
type: feature
ordinal: 185152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Follow-up to TASK-67: populate primary/subagent model pickers from configured providers rather than relying on shipped catalogs or manual IDs. Cover Anthropic, OpenRouter, and supported OpenAI-compatible model-list endpoints, including compatible local servers. Verify support per provider; do not assume Z.ai supports discovery. Ollama-native discovery is an optional adapter. Existing session-level Claude supportedModels and Codex model/list paths require started runners and are separate from settings discovery. Keep discovered catalogs separate from persisted choices. Automatic harness compatibility guarantees, inference-based connection testing, and cross-provider canonical equivalence/fallback mapping are outside scope.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Users can load and refresh IDs and available display names using the configured endpoint and credentials without starting a runner; large catalogs are searchable in both model pickers.
- [ ] #2 Loading, authentication failure, timeout and unsupported discovery states are clear; a last-successful cached list remains usable and is isolated by endpoint and credential context.
- [ ] #3 Manual IDs and saved selections survive errors or disappearance from remote results; refresh does not modify saved selections, defaults or canonical equivalence mappings.
- [ ] #4 Discovery excludes known unsuitable non-text models where metadata supports filtering, without claiming verified Claude/Codex compatibility; unsupported servers retain manual entry.
- [ ] #5 Credentials remain in the extension host and go only to the intended discovery endpoint, never webview snapshots, model caches or logs.
- [ ] #6 Tests cover discovery responses, failures, endpoint/credential changes, preserved selections/manual IDs and UI states; canonical settings design and architecture are reconciled at completion.
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0b1db-108a-70c0-bed3-f87004e4c4a3] executor: codex; requested follow-up captured only, no implementation started.
<!-- SECTION:NOTES:END -->
