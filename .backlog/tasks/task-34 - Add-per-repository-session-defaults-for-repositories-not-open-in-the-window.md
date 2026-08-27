---
id: TASK-34
title: Add per-repository session defaults for repositories not open in the window
status: To Do
assignee: []
created_date: '2026-08-26 19:45'
labels:
  - extension
  - settings
dependencies: []
type: enhancement
ordinal: 56000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
TASK-7 (B61, add extension and workspace preferences) added vsagent.claude.defaultModel, vsagent.codex.defaultModel and vsagent.defaultPermissionMode as VS Code settings at resource scope. VS Code resolves a folder scope by matching the resource uri against the folders currently open in the window, so a workspace or folder override cannot reach a session whose working directory sits in a repository that is not open. vsagent is a multi-repo session manager and routinely starts sessions in exactly those repositories, so for many real sessions only the user-level setting applies.

Reading the target repository's .vscode/settings.json off disk is deliberately not the answer: trusting settings that arrive with a merely-cloned repository is the risk the escalation clamp in packages/extension/src/preferences.ts exists to contain.

Instead, consider a vsagent-owned per-repository preference stored in context.globalState and keyed by absolute repo root, following the pattern in packages/extension/src/worktree-picker.ts (WORKTREE_PREF_KEY, the PreferenceStore seam, and repoPathForWorktreeList for resolving a managed worktree back to its repo root). Because the value is written by the user through vsagent rather than supplied by the repository, it needs no escalation clamp.

Design questions to settle before implementing: how the user sets a per-repo default (a command, a session-creation picker row like the worktree picker's Always/Never rows, or both); how a per-repo value composes with the existing VS Code settings, since resolveSessionDefaults in preferences.ts currently returns the merged result and a fourth precedence level has to slot in predictably; whether the per-repo value should also cover the permission mode or only the model; and how to surface and clear a remembered value.

Related: TASK-15.2 (key worktree preferences by repository) touches the same keying problem for the existing worktree preference and may share a helper. TASK-28 (review existing-worktree picker preference UX) covers the picker-row UX this would likely reuse.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A per-repository session default can be set for a repository that is not open in the window
- [ ] #2 Precedence between the per-repository value and the existing VS Code settings is documented and tested
- [ ] #3 No repository-supplied file is trusted as a source of permission escalation
- [ ] #4 A remembered per-repository value can be inspected and cleared
<!-- AC:END -->
