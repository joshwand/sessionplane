---
id: TASK-167
title: agent-profile-picker tests depend on the shell's API key variables
status: To Do
assignee: []
created_date: '2026-12-04T05:00:19Z'
labels:
  - test
  - extension
dependencies: []
ordinal: 347152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Two tests in packages/extension/test/agent-profile-picker.test.ts ('selecting a profile with no stored key and no ambient variable prompts, stores the key, and returns the profile' and 'cancelling the missing-credential prompt returns to the pick instead of resolving') read the real process environment. They fail whenever ANTHROPIC_API_KEY is set in the shell that runs the suite, as it is in agent shells on the developer machine, and pass with it unset. Seen on main and on feature/task-159-copilot-inference on 2026-12-03.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Both tests pass with ANTHROPIC_API_KEY, OPENAI_API_KEY and OPENROUTER_API_KEY set in the environment and with them unset
- [ ] #2 The tests control the ambient-variable lookup through a stub or injected environment rather than process.env
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
