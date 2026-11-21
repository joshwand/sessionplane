---
id: TASK-143.4
title: Add a starred and recent model shortlist stored by the daemon
status: To Do
assignee: []
created_date: '2026-11-21 20:09'
labels: []
dependencies:
  - TASK-143.3
documentation:
  - _memory/knowledgeBase/designs/model-picker.md
parent_task_id: TASK-143
ordinal: 268152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The composer picker should open to a short list for large catalogs: the current model, starred models and recently used models, with the full catalog reachable by typing. Stars and recents are usage state stored by the daemon, keyed by profile ID (by provider for unprofiled sessions), so the VS Code and web clients share them.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The daemon persists starred and recent model IDs per profile and delivers them with the model list, re-sending on change
- [ ] #2 Setting a model on a session records it as a recent for that profile, capped at a named limit
- [ ] #3 Stars can be toggled from the composer and settings pickers and survive a daemon restart
- [ ] #4 For catalogs above a named threshold, the composer empty-query view shows current, starred, then recent models; any query searches the full catalog
- [ ] #5 The settings picker lists the full catalog with starred models first
- [ ] #6 A starred or recent ID no longer in the catalog stays selectable and is marked as a saved ID
- [ ] #7 Daemon and webview tests cover persistence, ordering and the threshold boundary
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
