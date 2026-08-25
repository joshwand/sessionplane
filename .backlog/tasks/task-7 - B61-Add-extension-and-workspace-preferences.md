---
id: TASK-7
title: B61 Add extension and workspace preferences
status: In Progress
assignee:
  - '@claude'
created_date: '2026-08-24 06:04'
updated_date: '2026-08-25 06:50'
labels:
  - triage
  - extension
  - settings
dependencies: []
type: feature
ordinal: 7000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Add the missing extension/workspace preference surface, including default model and default permission behavior. Respect VS Code configuration scopes and preserve existing session behavior.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Users can configure a default model at an appropriate VS Code scope
- [ ] #2 Users can configure default permission behavior at an appropriate VS Code scope
- [ ] #3 Workspace overrides and extension defaults resolve predictably
- [ ] #4 Existing users retain safe defaults after upgrade
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
OPEN DECISIONS (provisional answers marked; confirm before implementing step 2):
D1. Permission-mode scope. A committed .vscode/settings.json could otherwise silently default new sessions to bypassPermissions. Provisional: scope 'resource' so workspace/folder overrides work, but clamp escalation -- a workspace-level value may only de-escalate relative to the user-level value. Mirrors Claude Code's own filterEscalatingDefaultMode treatment of project settings. Alternatives: no clamp (workspace wins outright); or scope 'application' (user/machine only, workspace ignored).
D2. Default-model shape. Claude and Codex use disjoint model id namespaces. Provisional: per-provider settings vsagent.claude.defaultModel and vsagent.codex.defaultModel, each empty-string by default meaning defer to that provider's own default. Alternative: one shared vsagent.defaultModel.

CURRENT STATE (researched 2026-08-24)
- packages/extension/package.json has no contributes.configuration block at all, and there are no real workspace.getConfiguration call sites outside test stubs. This surface is built from scratch.
- There is no hardcoded default model anywhere. daemon server.ts Server.create only sets model when params.model is defined; otherwise the Claude SDK / Codex CLI applies its own default. Same for permissionMode.
- extension.ts createSession builds params { cwd, provider, worktree? } and never passes model or permissionMode.
- PERMISSION_MODES enum lives in packages/protocol/src/types.ts alongside isPermissionMode.
- Closest existing preference pattern is packages/extension/src/worktree-picker.ts, but it uses context.globalState rather than contributes.configuration. Reuse its PreferenceStore-style testability seam, not its storage.

PLAN
1. Add contributes.configuration to packages/extension/package.json: vsagent.claude.defaultModel (string, default empty), vsagent.codex.defaultModel (string, default empty), vsagent.defaultPermissionMode (enum over PERMISSION_MODES, default 'default', with enumDescriptions). Empty string and 'default' preserve today's behavior exactly, satisfying AC#4.
2. New packages/extension/src/preferences.ts: a resolveSessionDefaults(config, provider) that reads the settings, validates permission mode via isPermissionMode from the protocol package, applies the D1 clamp, and returns { model?, permissionMode? } with undefined for unset. Takes a config-reader interface rather than calling vscode.workspace.getConfiguration directly, so it is unit-testable against a stand-in the way worktree-picker.test.ts does.
3. Wire it into createSession in packages/extension/src/extension.ts: read config scoped to the session cwd Uri so folder-level overrides resolve, merge the result into the sessions.create params. Omit keys that resolve to undefined so the daemon's existing 'only set when defined' branches keep working untouched.
4. Tests: new packages/extension/test/preferences.test.ts covering resolution precedence, the escalation clamp, invalid/unknown values falling back safely, and empty-string model meaning unset. Run with pnpm --filter vsagent exec vitest run test/preferences.test.ts.
5. Verify: narrow vitest runs during the loop, then pnpm -r test once at the end. Manual check that a configured default model and permission mode appear on a newly created session.

NOTES
- Creation-time only. Existing sessions and the in-session ComposerToolbar pickers are untouched, so a live session's model/permission changes still win.
- Do not fight Claude Code's own defaultMode from packages/daemon/src/settings.ts; the VS Code setting supplies sessions.create params, it does not rewrite Claude's settings chain.
<!-- SECTION:PLAN:END -->
