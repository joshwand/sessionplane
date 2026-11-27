---
id: TASK-152
title: Extension daemon client ignores VSAGENT_HOME
status: To Do
assignee: []
created_date: '2026-11-27 04:59'
labels:
  - extension
dependencies: []
type: bug
ordinal: 282152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
packages/extension/src/daemon-client.ts defaults vsagentDir to join(homedir(), '.vsagent') and does not read VSAGENT_HOME, while the daemon honors it. When VSAGENT_HOME points elsewhere the sidebar stays on 'Connecting to daemon...'. Found by the verify-cloud run script (TASK-149.4), which works around it by setting VSAGENT_HOME to the default. Decide whether the extension should honor VSAGENT_HOME and make client and daemon agree.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Extension and daemon resolve the same vsagent directory for any VSAGENT_HOME value, or the docs state why the extension ignores it
- [ ] #2 A test covers the chosen behavior
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
