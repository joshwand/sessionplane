---
id: TASK-160.8
title: 'Copilot provider: Provider generalisation: webview'
status: To Do
assignee: []
created_date: '2026-12-01T21:43:44Z'
labels:
  - copilot
  - provider
dependencies:
  - TASK-160.4
references:
  - _memory/knowledgeBase/designs/copilot-provider.md
parent_task_id: TASK-160
ordinal: 313152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Subtask 6 of the approved Copilot provider design (_memory/knowledgeBase/designs/copilot-provider.md, section 10). SessionPlane is adding GitHub Copilot as a third agent provider through @github/copilot-sdk, behind the sessionplane.copilot.enabled flag. Files in scope: `webview/src/provider.tsx`, `App.tsx`, `ComposerToolbar.tsx`, `sidebar/model.ts`, settings views. Read the design sections relevant to these files before planning; facts marked [T] or [A] there still need verifying in this task.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 No `useIsCodex`-style site treats "not Codex" as Claude
- [ ] #2 Claude-only controls are hidden or explained for Copilot
- [ ] #3 the sidebar groups Copilot sessions under "Copilot"
- [ ] #4 webview model tests cover the provider capability gating
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
