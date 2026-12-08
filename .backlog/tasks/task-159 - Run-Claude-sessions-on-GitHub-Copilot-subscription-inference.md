---
id: TASK-159
title: Run Claude sessions on GitHub Copilot subscription inference
status: Done
assignee:
  - '@claude'
created_date: '2026-12-01T20:34:53Z'
updated_date: '2026-12-08T15:21:37Z'
labels:
  - copilot
  - provider
  - claude
dependencies: []
references:
  - _memory/knowledgeBase/reference/github-copilot.md
ordinal: 294152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Users with a GitHub Copilot plan want to run SessionPlane Claude sessions billed to Copilot, as VS Code's own Claude harness does, instead of needing an Anthropic API key or Claude subscription. Copilot's API (CAPI) serves the Anthropic Messages API directly with a GitHub OAuth token as bearer; a 2026-12-01 probe confirmed it with both a gh CLI token and a VS Code GitHub sign-in token while identifying honestly as SessionPlane. The endpoint is undocumented for third parties, so the feature must be opt-in and labelled at the user's risk. Findings are in the linked reference. Subtasks carry the work.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A user can create a Claude session whose inference is billed to their Copilot plan, without an Anthropic credential
- [x] #2 All subtasks are Done or explicitly dropped with a reason
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[bfc81fa3-bf67-4dea-81e8-9a92c19e3a30] executor: claude. User approved; merged feature/task-159-copilot-inference into main as dac9ea4. Only conflicts were in systemArchitecture.md and copilot-claude-transport.md, resolved to main's newer text, then status lines updated to say the work is on main. Full run on the merged main tree: protocol 99, session-view 75, transcript 259, webview 1217, daemon 1539 passed and 5 skipped, extension 818; typecheck clean; no failures. Follow-ups filed: TASK-169 (Copilot usage across a session ID change), TASK-170 and TASK-171 (intermittent test failures).
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-12-03T16:13:00Z

---

executor: claude
session: 6d5b6303-e3d9-43ea-923c-f6cf01f0a64a
starting: cut feature/task-159-copilot-inference from main (worktree .claude/worktrees/feature-task-159); subtask branches start from it. Beginning with TASK-159.1 design.

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[bfc81fa3-bf67-4dea-81e8-9a92c19e3a30] SessionPlane can run Claude sessions on GitHub Copilot inference with no Anthropic credential, through the opt-in "GitHub Copilot (unofficial)" profile: a daemon loopback proxy to the Copilot API with per-session credentials, GitHub token from VS Code sign-in or gh held in daemon memory, risk notice and trusted-workspace gating, repair messages, the account's live Claude model list with credit prices and unavailable models marked, and persisted per-session credit usage shown beside spend. All seven subtasks are Done; a live turn with tool use was shown in a real VS Code. Known limits: 403/429 bodies, Opus and business/enterprise plans untested (TASK-159.4 criterion 8 partly met); follow-ups TASK-169 to TASK-171. Merged to main as dac9ea4.
<!-- SECTION:FINAL_SUMMARY:END -->
