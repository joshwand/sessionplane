---
id: TASK-78.3
title: Rewrite the root README for public users
status: Done
assignee:
  - '@claude'
created_date: '2026-11-11T18:20:00Z'
updated_date: '2026-11-29T07:23:14Z'
labels: []
dependencies:
  - TASK-78.5
  - TASK-78.8
parent_task_id: TASK-78
ordinal: 255152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The root README is written for the author: dev commands, provider-profile reference and a private gh-authenticated install. Public readers need to learn what vsagent is, whether it fits them, and how to install and start using it.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 README opens with what vsagent is and a feature list that matches shipped behavior (no planned features presented as shipped)
- [x] #2 Requirements state the minimum VS Code version and that Claude Code and/or Codex CLI must be installed and authenticated
- [x] #3 Install instructions use the public GitHub Releases page and need no gh authentication
- [x] #4 A quick start walks from install to resuming or starting a session
- [x] #5 A privacy and data-handling section explains read-only ~/.claude access, the loopback daemon with bearer token, state in ~/.vsagent, and sessions outliving the editor
- [x] #6 Provider-profile reference moves to docs/providers.md with its content preserved and linked from the README
- [x] #7 Development and release instructions are linked from CONTRIBUTING.md rather than duplicated
- [x] #8 packages/extension/README.md no longer describes private distribution
- [x] #9 All relative links resolve
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
User decisions [080caeca-3d8b-4b55-a69e-637d9daf2cd9]: proceed before TASK-78.8 (rename) using the name "vsagent"; the rename task's repo-wide search will catch the README. Omit the license section until TASK-78.2 is decided.
1. Move provider-profile reference verbatim to docs/providers.md.
2. Rewrite root README: what it is, shipped feature list (verified against code), requirements (VS Code >=1.95, Claude Code and/or Codex CLI installed and authenticated), install from public Releases page without gh, quick start, privacy/data handling, links to CONTRIBUTING.md, SECURITY.md, docs/providers.md.
3. Drop Development/Releasing/private install from README (covered by CONTRIBUTING.md).
4. Update packages/extension/README.md to drop private-distribution wording.
5. Check all relative links resolve; reconcile repoStructure.md.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[080caeca-3d8b-4b55-a69e-637d9daf2cd9] Implemented by delegated Sonnet worktree agent (771a78a providers move, f15cb71 README rewrite, bf0317d extension README + CONTRIBUTING note on scripts/install.sh); orchestrator fix 601a19d replaced an overbroad "sends nothing" claim with the actual network requests (provider model discovery, allowed remote image hosts; other fetch sites are 127.0.0.1 healthz). Merged as 4982dfd. Verified: docs/providers.md equals the old README section apart from heading levels; feature list and commands checked against packages/extension/package.json; privacy claims checked in server.ts (127.0.0.1 listen, randomBytes token), registration.ts (0600), idle.ts (45 min, blocked while runners active), auth-status.ts (read-only ~/.claude). All relative links resolve (script check). Not verified: Releases URL returns 404 anonymously because the repo is still private, so the install steps can only be exercised after the visibility flip; GitHub rendering not viewed. Proceeded ahead of TASK-78.8 by user decision; README uses "vsagent" and the rename will cover it. No license section by user decision (TASK-78.2). Remaining gh-only installer: scripts/install.sh (out of scope). Docs: repoStructure.md updated with docs/providers.md; systemArchitecture.md and designs unchanged (docs-only).

[080caeca-3d8b-4b55-a69e-637d9daf2cd9] Persona review (newcomer, security, fact-check, editor) and landscape research led the user to redirect the README: lead with positioning (command center for agent harnesses wherever they run, any auth or LLM gateway incl. on-prem, harness-agnostic, no vendor lock-in; IDE today, web/phone/self-hosted planned), add "When to use vsagent" and a plain-list "Where this is going", cut implementation detail (env vars, permission enum, token/file-mode detail) to docs/SECURITY.md. User decisions: license MIT (stated in README); platforms macOS, Linux, Windows via WSL supported, native Windows untested; roadmap items unlinked; a worktree agent writes the draft for user review before any merge.

[559685ca-64bb-455e-ab47-6a6ec16c15de] Repositioned README (branch worktree-agent-aea1f167c97fd448e, tip 9016e81, drafted in session 8203f2a6) approved by user and merged to main as c659ecf. Touches README.md, packages/extension/README.md, CONTRIBUTING.md, SECURITY.md. No architecture or design docs affected (user-facing docs only).

[559685ca-64bb-455e-ab47-6a6ec16c15de] Closed at user direction with known gaps: (1) AC3/AC9 GitHub Releases and Issues links return 404 unauthenticated while the repo is private; relative links and the CONTRIBUTING.md#troubleshooting anchor verified. Recheck live links when the repo goes public. (2) AC5 deviation: README Privacy section summarizes and defers bearer token, ~/.vsagent and file-permission detail to SECURITY.md (which covers them); it no longer claims read-only ~/.claude access because that was verified for Claude Code only, not Codex. (3) TASK-78.8 rename still To Do; README uses 'vsagent'. DoD: no architecture or design docs affected, user-facing docs only.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-27 05:49
---
executor: claude
session: 080caeca-3d8b-4b55-a69e-637d9daf2cd9
starting: delegating README rewrite to a worktree agent
---

created: 2026-11-27 06:02
---
executor: claude
session: 080caeca-3d8b-4b55-a69e-637d9daf2cd9
Reopened: the merge (4982dfd) and Done status were applied without user approval. The merge stays on main by user decision; the task awaits user review of the README before acceptance criteria are checked and the task is closed.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Rewrote the root README as a product README (pitch, when-to-use, features, supported-harness table, requirements, install, quick start, privacy, roadmap) and aligned packages/extension/README.md, CONTRIBUTING.md and SECURITY.md. First draft merged as 4982dfd; repositioned version merged as c659ecf after persona reviews and competitor research (session 8203f2a6). Verified: relative links and anchors resolve, VS Code minimum matches package.json (^1.95.0). Not verified: public Releases/Issues links (repo private). Follow-ups: recheck links at publication; TASK-78.8 rename; TASK-78.4 screenshots.
<!-- SECTION:FINAL_SUMMARY:END -->
