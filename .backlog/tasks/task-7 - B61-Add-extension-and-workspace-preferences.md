---
id: TASK-7
title: B61 Add extension and workspace preferences
status: Pending Review
assignee:
  - '@claude'
created_date: '2026-08-24 06:04'
updated_date: '2026-08-26 19:46'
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
- [x] #1 Users can configure a default model at an appropriate VS Code scope
- [x] #2 Users can configure default permission behavior at an appropriate VS Code scope
- [x] #3 Workspace overrides and extension defaults resolve predictably
- [x] #4 Existing users retain safe defaults after upgrade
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

DECIDED 2026-08-25 by Alex: both provisional answers confirmed. D1 = workspace-overridable with escalation clamped. D2 = per-provider default model settings.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
IMPLEMENTED on branch task-7-preferences, 5 commits 1a8f401..fa0708c (branched off 237cac8 v0.1.10, not pushed).

Files: packages/extension/package.json (+39, contributes.configuration), src/preferences.ts (new, 165 lines), src/extension.ts (+37, createSession wiring), test/preferences.test.ts (new, 19 tests).

Settings added, all scope 'resource': vsagent.claude.defaultModel (string, default empty), vsagent.codex.defaultModel (string, default empty), vsagent.defaultPermissionMode (enum over PERMISSION_MODES with enumDescriptions, default 'default').

VERIFICATION run by the orchestrator, not relayed from a subagent: pnpm -r build clean across all six packages. pnpm -r test green: protocol 24, session-view 73, transcript 211, webview 777, daemon 433 (+2 skipped), extension 260. Extension rose 241 -> 260, matching 19 new preference tests.

ADVERSARIAL REVIEW (Sonnet) found one real defect and two coverage gaps; all three fixed.
- Defect, fixed in 7aaccdf: the createSession comment claimed a session started in another repo picks up that repo's folder settings. False. vscode.workspace.getConfiguration(section, uri) resolves a folder scope by matching the uri against the currently open workspace.workspaceFolders; VS Code will not read a settings file from a folder that is not open. Verified against the vscode.d.ts docs directly. Comment rewritten to state the real behavior.
- Gap, fixed in fa0708c: no test covered the realistic fresh install where inspect() returns globalValue undefined but defaultValue present while a workspace value escalates. This is a different code path from the inspect()-returns-undefined short circuit.
- Gap, partly fixed in fa0708c: AC#4 now has a unit test asserting key ABSENCE via 'model' in result, since key absence rather than an undefined value is what preserves the daemon's behavior.

The clamp logic itself survived attack: the reviewer could not construct a config where a workspace or folder value beats the user value. It independently confirmed the dontAsk-below-default ranking against the daemon's own ESCALATING_DEFAULT_MODES in packages/daemon/src/settings.ts, and confirmed an invalid settings value cannot reach assertSupportedPermissionMode because the extension drops unrecognized modes first.

Worth knowing: two escalation guards now exist over two different files and neither is aware of the other. The clamp here governs .vscode/settings.json. The Claude Agent SDK's own filterEscalatingDefaultMode governs .claude/settings.json and already stripped bypassPermissions/auto/acceptEdits from the project and local tiers before this task.

TWO ACCEPTANCE CRITERIA AWAIT JOSH'S DECISION; do not check them unilaterally.
AC#3: resolution is predictable and tested, but workspace and folder overrides only apply when the session cwd sits inside a folder open in the current window. That is VS Code's own semantics; the alternative is reading a foreign repo's settings off disk, which is the risk the clamp exists to prevent. Options put to Alex: (a) check it and document the open-folder requirement in the setting's markdownDescription, (b) check it and file a follow-up for a vsagent-owned per-repo preference in globalState keyed by repo root, the worktree-picker pattern, which would cover non-open repos without trusting repo-supplied files, (c) treat it as unmet and design that mechanism first.
AC#4: covered by the key-absence unit test plus a hand trace comparing pre- and post-change params. createSession is an unexported closure inside activate, so the real params object is untested. Options put to Alex: accept that coverage, or extract a params-builder the way createSessionStateController was extracted and add a wiring test.

DECIDED by Alex 2026-08-26, resolving the two open acceptance criteria.

AC#3 (workspace overrides and extension defaults resolve predictably): checked, and a follow-up filed as TASK-34 (add per-repository session defaults for repositories not open in the window). Resolution is predictable, tested, and matches how every VS Code extension behaves; the open-folder requirement is a property of the VS Code API, not of this implementation. Commit ff108e0 documents that requirement in all three settings' markdownDescription so it is visible in the Settings UI rather than left to be inferred from an override that silently does nothing.

AC#4 (existing users retain safe defaults after upgrade): checked on the key-absence unit test plus a traced comparison of the params object before and after the change. Key omission is the mechanism that actually preserves the old behavior, and it is directly tested. TASK-34 does not cover this; a wiring-level test would need a params-builder extracted out of activate, which Alex chose not to do.

Correcting a wording problem in the notes above: earlier entries refer to acceptance criteria by bare number. Read them as AC#1 (users can configure a default model at an appropriate VS Code scope), AC#2 (users can configure default permission behavior at an appropriate VS Code scope), AC#3 (workspace overrides and extension defaults resolve predictably), AC#4 (existing users retain safe defaults after upgrade).

Final verification after the documentation commit: pnpm -r build clean across all six packages; pnpm -r test green at 1778 passed, 2 skipped (protocol 24, session-view 73, transcript 211, webview 777, daemon 433, extension 260). Both run by the orchestrator directly rather than relayed from a subagent.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added the extension's first contributes.configuration block, giving vsagent three session-creation preferences at resource scope: vsagent.claude.defaultModel and vsagent.codex.defaultModel (per provider, because Claude and Codex name models in disjoint namespaces, each empty by default meaning defer to that provider) and vsagent.defaultPermissionMode (enum over PERMISSION_MODES, default 'default'). A new packages/extension/src/preferences.ts resolves them and createSession merges the result into the sessions.create params, omitting anything left at its default so the daemon keeps deferring to the provider exactly as before.

Workspace and workspace-folder values may only de-escalate the permission mode relative to the user-level value, ranked by autonomous capability (plan < dontAsk < default < acceptEdits < auto < bypassPermissions), so a .vscode/settings.json arriving with a cloned repository cannot widen what an agent may do unasked; the user is warned when a clamp fires. Settings seed new sessions only, leaving the in-session model and permission pickers authoritative for a running session.

Verified with pnpm -r build clean across all six packages and pnpm -r test green at 1778 passed, 2 skipped, including 19 new tests in packages/extension/test/preferences.test.ts covering per-provider model keys, empty and non-string model values, user-level trust, workspace de-escalation, the escalation clamp including the fresh-install case where only defaultValue is set, workspaceFolderValue precedence, unrecognized values falling through, and key absence on a fresh install. A Sonnet adversarial review attacked the clamp without finding a bypass and independently corroborated the dontAsk-below-default ranking against the daemon's own ESCALATING_DEFAULT_MODES; it did catch a false claim in a code comment about how a resource scope resolves, fixed in 7aaccdf.

Six commits on branch task-7-preferences, 1a8f401..ff108e0, branched from 237cac8 (v0.1.10) and not pushed. Follow-up TASK-34 (add per-repository session defaults for repositories not open in the window) covers the case VS Code's resource scope cannot reach.
<!-- SECTION:FINAL_SUMMARY:END -->
