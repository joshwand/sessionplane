---
id: TASK-159.5
title: Copilot model catalog and credit usage for Claude profiles
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-01T20:35:29Z'
updated_date: '2026-12-06T09:00:22Z'
labels:
  - copilot
  - models
dependencies:
  - TASK-159.3
references:
  - _memory/knowledgeBase/reference/github-copilot.md
parent_task_id: TASK-159
ordinal: 299152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Copilot enables a per-account subset of Claude models (some disabled by policy or plan) and reports credit usage in copilot_usage, which the Claude SDK discards. Users should see the models they can actually use and what a session cost.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The model picker for a Copilot profile lists the models CAPI reports as enabled for Messages
- [ ] #2 Disabled models are hidden or marked with the reason CAPI gives
- [ ] #3 Per-session Copilot credit usage captured by the proxy is shown in the UI, in units the design confirms
- [ ] #4 Slot default models for a Copilot profile are chosen from the enabled catalog
- [ ] #5 ModelPricing for Copilot models is filled in USD converted from credits at 0.01 USD per credit (1e9 nano-AIU per credit), with credits shown beside it
- [ ] #6 Models refused with model_not_available_for_integrator are marked unavailable in the daemon catalog cache and in the picker
- [ ] #7 A models.discover adapter serves the Copilot preset, and a protocol field carries per-session Copilot usage; disabled models either get a disabled field on ModelChoice or are hidden with that choice stated
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] Scope widened per approved design copilot-claude-transport.md section 9.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-12-06T09:00:22Z

---

executor: claude
session: bfc81fa3-bf67-4dea-81e8-9a92c19e3a30
starting: research and plan (Opus planning agent) against copilot-claude-transport.md and the feature branch

---
<!-- COMMENTS:END -->
