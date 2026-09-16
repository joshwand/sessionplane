---
id: TASK-80
title: Require architecture and design reconciliation at task completion
status: Done
assignee:
  - '@codex'
created_date: '2026-09-16 17:32'
updated_date: '2026-09-16 17:34'
labels: []
dependencies: []
type: docs
ordinal: 178152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Require documentation reconciliation as implementation lands, keep canonical designs under _memory/knowledgeBase/designs, and migrate the detached-work design while preserving historical links.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Working agreements require architecture and design review before completion, including explicit no-impact reasons.
- [x] #2 Detached-work design content is preserved under _memory and existing task documentation links resolve there.
- [x] #3 Project Definition of Done and memory navigation reflect the documentation policy.
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Update shared agreements and project DoD; preserve and relocate the detached-work design with a Backlog redirect; update task links via CLI; verify content and references; commit documentation.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0ab43-0921-7b53-b9b9-60fa26895e3c] Updated AGENTS.md Memory completion rules, .backlog/config.yml default DoD, systemArchitecture.md maintenance guidance, repoStructure.md navigation, and designs/README.md. Migrated the detached-work design body byte-for-byte into _memory/knowledgeBase/designs/m3-detached-work.md, retaining doc-1 only as a redirect; updated 31 tasks through CLI and two current-state links. Verified body equality, task links, index/redirect targets, default DoD inheritance on this task, and git diff --check. No application behavior changed; architecture content catch-up and reconciliation of older design implementation status were not part of this policy/location change.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-16 17:33
---
executor: codex
session: 01a0ab43-0921-7b53-b9b9-60fa26895e3c
starting: Update completion agreements and consolidate canonical designs in _memory.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0ab43-0921-7b53-b9b9-60fa26895e3c] Documentation reconciliation is now required before implementation completion, with explicit no-impact reasons where appropriate. All canonical designs live under _memory/knowledgeBase/designs. Preserved migrated content exactly and verified 31 task links, design navigation, inherited completion checks, and whitespace checks. Documentation-only change; no runtime tests needed.
<!-- SECTION:FINAL_SUMMARY:END -->
