---
id: TASK-78.8
title: Choose and apply a new product name before going public
status: Done
assignee:
  - '@claude'
created_date: '2026-11-25T02:20:00Z'
updated_date: '2026-12-01T20:10:29Z'
labels: []
dependencies: []
references:
  - https://code.visualstudio.com/brand
  - >-
    https://www.microsoft.com/en-us/legal/IntellectualProperty/Trademarks/EN-US.aspx
  - https://code.visualstudio.com/api/references/extension-manifest
  - _memory/knowledgeBase/designs/web-remote-mvp.md
parent_task_id: TASK-78
ordinal: 272152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The name "vsagent" conflicts with Microsoft VS Code brand guidelines (https://code.visualstudio.com/brand): they discourage abbreviating the product name (e.g. "vscode", "VSC") and prohibit names implying Microsoft or VS Code team endorsement; "VS" also evokes the separate Visual Studio trademark. The name also ties the product to one editor, while the architecture already treats VS Code as one client of an editor-independent daemon: the planned web/mobile client and remote sessions (TASK-16, _memory/knowledgeBase/designs/web-remote-mvp.md) reuse the same protocol and UI with no VS Code. The new name therefore identifies the product as a whole and must not reference any editor; only the VS Code extension listing adds the "[Name] for Visual Studio Code" qualifier that Microsoft asks for. Renaming before the repository is public avoids migrating installed users, because the name is embedded in the extension ID, `vsagent.*` settings and commands, the `~/.vsagent` state directory, and `@vsagent/*` package names. The user chooses the name; this task applies it. Blocks the README rewrite and screenshots, which would otherwise show the old name.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The user has chosen a new product name that does not reference VS Code, Visual Studio or any other editor, and it is confirmed unused as a VS Code Marketplace extension name and displayName and as a GitHub repository name
- [x] #2 Only the VS Code extension listing (manifest displayName and description) uses the "[Name] for Visual Studio Code" form; the daemon, protocol and shared packages, the state directory, the repository and the README use the bare product name
- [x] #3 Settings keys, command IDs, view IDs, workspace package names, the state directory and user-visible strings use the new name, and a repository-wide search for the old name finds only intentional historical references
- [x] #4 Existing local state and settings under the old name are migrated or the user has explicitly accepted dropping them
- [x] #5 The workspace build and test suite pass and a packaged VSIX installs and runs under the new name
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Name: SessionPlane. Lowercase id sessionplane; env prefix SESSIONPLANE_; state dir ~/.sessionplane; packages @sessionplane/*; extension joshwand.sessionplane, displayName "SessionPlane for Visual Studio Code". Rename surface measured 2026-11-28: 3,914 occurrences in 386 tracked files outside .backlog/ and _memory/ (daemon 163 files, webview 88, extension 65, transcript 34).

One brief per step, each in its own worktree, sequenced because steps 1-3 overlap in imports and the daemon-client:
1. Workspace packages: rename @vsagent/* to @sessionplane/* (package.json names, imports, tsconfig/vitest/esbuild config, pnpm-lock). Verify pnpm -r build and pnpm -r test, same test count.
2. Daemon runtime identity: ~/.vsagent to ~/.sessionplane, VSAGENT_* env vars to SESSIONPLANE_*, socket/marker prefixes (vsagent-codex-, vsagent-path:, vsagent-supervisor etc.), log/process names. Includes state-dir migration per the step-4 decision, and orphan cleanup that still recognises old-prefix sockets. Daemon and extension daemon-client tests.
3. Extension manifest and IDs: extension name, displayName/description, vsagent.* settings, commands, views, view containers, custom editor viewType, vsagent-session URI scheme and file suffix; all TS references and tests. Reads old vsagent.* user/workspace settings and writes them under sessionplane.* once.
4. Extension-scoped state: globalState (pinned/archived sessions, worktree prefs) and SecretStorage (provider profile keys, environment secrets) are keyed by extension ID and do not carry over to joshwand.sessionplane. Approach per user decision (see open question).
5. User-facing text and docs: UI strings, README, docs/, SECURITY.md, LICENSE, THIRD_PARTY_NOTICES, scripts (install.sh, install-local.sh, release asset names), spikes. Repo-wide search leaves only intentional historical references (git history, Backlog records, dated memory).
6. Integration (orchestrator on main): rename GitHub repo joshwand/vsagent to joshwand/sessionplane (user action) and update origin; reconcile _memory/ (systemArchitecture, repoStructure, productContext, theTechContext, designs incl. vsagent-plan.md) on main; package the VSIX, install it, confirm it runs under the new name and that migrated state and settings appear. Full build and suite run once here.

Agent roles: Sonnet implements and reviews; Haiku may apply mechanical replacements. Budget ~40 tool calls per brief; commit at each verified checkpoint.

Revision: step 2 is split into 2a (rename the state dir default, SESSIONPLANE_* env vars and runtime prefixes; no migration) and 2b (one-time migration of ~/.vsagent to ~/.sessionplane, designed from 2a's inventory of durable vs ephemeral state; never moves state from under a live old daemon). Each is one brief. Agents must confirm their worktree is based on current main before editing.

Revision: step 3 is split into 3a (extension ID joshwand.sessionplane, displayName, all contributed vsagent.* IDs, sessionplane-session and sessionplane-fh URI schemes, VSIX/install names) and 3b (one-time copy of old vsagent.* user/workspace settings to sessionplane.*, using 3a's key list).
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[9ada3a9e-da1a-46f0-8ecb-091f4224997d] Created from TASK-78.2 license discussion; user agreed the vsagent name should change before the public flip.

[9ada3a9e-da1a-46f0-8ecb-091f4224997d] User direction: the "for Visual Studio Code" form applies only to the extension listing; the product name must stay editor-neutral because of the planned move toward web-native clients (TASK-16).

[9301883a-fea1-4c26-942f-6424d74368d2] Name chosen by user: SessionPlane (lowercase id sessionplane). Selection criteria from user: descriptive name, domain free in a mainstream TLD (.com/.dev/.app/.ai/.io/.sh); trademark search not required. RDAP lookups 2026-11-28: sessionplane.com registered; .io, .sh, .ai, .dev, .app unregistered (premium pricing not checked). No VS Code Marketplace extension named or displayed as SessionPlane. GitHub: one empty repo named sessionplane, no agent-related repos. npm: unscoped 'sessionplane' unregistered. Rejected along the way: every agent-* descriptive name (agenthub, agentplane, agentboard and ~40 more have all six TLDs registered); crewplane (existing AI-agent project); sessiond (confusable with the SessionDeck Marketplace extension, a Claude Code/Codex session monitor). Domains not yet registered.

[9301883a-fea1-4c26-942f-6424d74368d2] User decisions: (1) extension-scoped globalState and SecretStorage under joshwand.vsagent are dropped, not migrated; user re-pins sessions and re-enters secrets once (satisfies AC #4 by explicit acceptance for that state; ~/.vsagent state dir and vsagent.* settings are still migrated per plan steps 2-3). (2) Clean break: no VSAGENT_* env fallbacks and no legacy vsagent-session: URI support after the rename. (3) Start step 1 (workspace package rename).

[9301883a-fea1-4c26-942f-6424d74368d2 / step-1 agent] Step 1 done on branch worktree-agent-afbf953c696d648d3: renamed @vsagent/{daemon,protocol,session-view,transcript,webview} to @sessionplane/*, root vsagent-monorepo to sessionplane-monorepo, regenerated pnpm-lock.yaml via pnpm install. git grep '@vsagent/' outside .backlog/_memory is empty. Branch merged with main afterwards. Left: later steps (extension ID, settings/command IDs, ~/.vsagent, env vars, UI strings) and _memory updates by orchestrator.

[9301883a-fea1-4c26-942f-6424d74368d2] Step 1 merged to main (merge of worktree-agent-afbf953c696d648d3 at c993861; branch merged current main first to resolve a stale base). Orchestrator verification on the merged branch: pnpm -r build passes; pnpm -r --no-bail test: protocol 85, session-view 75, transcript 259, webview 1195, daemon 1330 (+5 skipped), extension 757, no failures; pnpm install --frozen-lockfile clean; no @vsagent/ references outside .backlog/_memory. Independent Sonnet review: no missed references, no out-of-scope or behavioural changes. Memory updated on main: repoStructure.md, designs/model-catalog-discovery.md, designs/sidebar-webview-plan.md, reference/claude-store-facts.md (package scope only; VSAGENT_* and ~/.vsagent wording waits for step 2). systemArchitecture.md has no package-scope references. Next: step 2 (daemon runtime identity).

[9301883a-fea1-4c26-942f-6424d74368d2 / step-2a agent] Step 2a on branch worktree-agent-a597f555294f00257: default state dir ~/.sessionplane (daemon env.ts and extension daemon-client agree), vsagentDir renamed stateDir, all VSAGENT_* env vars now SESSIONPLANE_*, identity rules path ~/.config/sessionplane/identity-rules.txt, runtime prefixes/markers (temp dirs, codex socket dir, sessionplane-path, sessionplane-delivery) renamed. Verified: pnpm -r build clean; pnpm -r test all green (protocol 85, session-view 75, transcript 259, webview 1195, daemon 1330+5 skipped, extension 757). Left for other steps/ambiguous: vsagent-fh scheme, vsagent-no-auth placeholder, vsagent-smoke-test-profile, vsagent-preview-test, vite plugin name, vsagent-verify E2B template, fixture worktree-name strings, vsagent-monorepo, release vsix names. Not done: state migration (2b), _memory updates (orchestrator).

[9301883a-fea1-4c26-942f-6424d74368d2] Step 2a merged to main (worktree-agent-a597f555294f00257 at 928c765). Orchestrator verification on the branch: pnpm -r build passes; pnpm -r --no-bail test counts identical to post-step-1 main (85/75/259/1195/1330+5 skipped/757), no failures; no VSAGENT_ or ~/.vsagent outside .backlog/_memory except recorded transcript fixtures. Independent Sonnet review: no defects; every renamed marker/prefix has one shared constant for producer and consumer. Memory updated on main (env var names, state dir, identity-rules path, codex socket prefix) in basicTruths (projectScope, repoStructure, theTechContext, systemArchitecture) and designs (vsagent-plan, daemon-lifecycle, m3-detached-work, agent-lifecycle, cloud-verification, detached-job-completion-delivery, web-remote-mvp, custom-settings-window). Step 2b decisions (user): new daemon finding ~/.vsagent and no ~/.sessionplane moves it automatically only when the old daemon and every old job supervisor have stopped; otherwise it refuses to start and tells the user to stop the old one first. The migration also removes leftover vsagent-codex-* temp socket dirs. Deferred to step 5 or later decision: vsagent-no-auth placeholder, vsagent-fh URI scheme, vsagent-verify E2B template, test fixture extension names.

[9301883a-fea1-4c26-942f-6424d74368d2 / step-2b agent] Step 2b: added packages/daemon/src/state-migration.ts (one-time rename ~/.vsagent -> ~/.sessionplane at daemon start, before mkdir/lock; skipped when SESSIONPLANE_HOME set, no legacy dir, or new dir exists). Refuses (daemon exits 1, prints SESSIONPLANE_STATE_MIGRATION_REFUSED line on stderr) if old daemon (daemon.json, daemon.lock owners) or any jobs/*/supervisor.json supervisor is alive or unverifiable, or rename fails. Temp sweep of dead vsagent-codex-* via new removeDeadCodexSocketDirs in runners/codex-orphans.ts. Extension daemon-client spawns daemon with stderr piped, reads the marker line, fails fast and calls onStartRefused -> showErrorMessage + sidebar message. Tests: daemon/test/state-migration.test.ts (16), extension daemon-client-startup (+1). Verified: pnpm -r build; tests protocol 85, session-view 75, transcript 259, webview 1195, daemon 1346+5 skipped, extension 758. Not done: runner-supervisor status.json dirs (supervisor/discovery.ts) are not scanned; docs update left to orchestrator.

[9301883a-fea1-4c26-942f-6424d74368d2 / step-2b agent] Review fixes: rename error re-checks paths (concurrent startup => skipped), lock owner procStart verified via verifyProcessIdentity, startedAt comparison only for darwin lstart format, startRefusal cleared per connectOnce, stderr comments updated. state-migration tests 19, daemon-client-startup 11; pnpm -r build clean.

[9301883a-fea1-4c26-942f-6424d74368d2] Step 2b merged to main (worktree-agent-aa1f42d4847aa90ba at 78e1847, after review fixes for the concurrent-rename race, lock-owner procStart, Linux start-time format, stale refusal state and comments). Orchestrator full run on the branch: build passes; protocol 85, session-view 75, transcript 259, webview 1194/1195, daemon 1349 (+5 skipped), extension 758. The one webview failure is the TASK-42 Sidebar clock test, which failed identically on unmodified main at 23:52 PST. Known gap: the repeat-reconnect refusal-report assertion was dropped; de-duplication is still guarded by reportedRefusal and covered on first connect. Not yet exercised against a real ~/.vsagent (planned in step 6). Memory updated on main: daemon-lifecycle.md (new Legacy state migration section) and systemArchitecture.md (daemon lifecycle line). Next: step 3 (extension ID, settings/commands/views, URI schemes, one-time settings copy).

[9301883a-fea1-4c26-942f-6424d74368d2 / step-3a agent] Step 3a done on branch worktree-agent-a1e3845b3196e9629: extension name sessionplane (ID joshwand.sessionplane), all contributed IDs/context keys/state keys/schemes (sessionplane-session, sessionplane-fh) renamed, legacy chat URI parsing removed, NO_AUTH placeholder renamed (env-only, not persisted). Baseline and final tests equal except extension 758 -> 757 (legacy-URI test removed). VSIX sessionplane-0.5.0.vsix. Manifest consistency script: 0 errors. Settings copy (3b) keys: sessionplane.{claude,codex}.{defaultModel,fallbackProfiles,primaryProfile}, defaultPermissionMode, disabledProviderProfiles, env, envSecrets, providerProfiles, remoteImageHosts.

[9301883a-fea1-4c26-942f-6424d74368d2] Step 3a merged to main (worktree-agent-a1e3845b3196e9629 at 89a0915). Orchestrator full run: build passes; 85/75/259/1195/1349 (+5 skipped)/757, no failures; extension -1 is the removed legacy chat-URI test (clean break). VSIX sessionplane-0.5.0.vsix packaged by the agent. Independent Sonnet review: manifest parity one-to-one with main (33 commands, 12 settings, same when clauses), no split identifiers. Also lost on upgrade, by the extension-ID change: webview localStorage prompt history and composer/blocking-card heights (user informed). Memory updated on main: contributed IDs, extension ID and URI schemes in 9 basicTruths/design/reference docs. User decision: rename SessionOrigin wire value 'vsagent' to 'sessionplane' in step 5. Step 5 also covers: three setting markdownDescriptions, .github ISSUE_TEMPLATE, verify-cloud VSIX names, daemon log/message prose. Next: step 3b settings copy for the 12 sessionplane.* keys.

[9301883a-fea1-4c26-942f-6424d74368d2 / step-3b agent] Legacy settings import: packages/extension/src/legacy-settings.ts (+ legacy-settings-host.ts, called early in activate). inspect() returns globalValue/workspaceValue/workspaceFolderValue for undeclared vsagent.* keys, proven in a real Extension Host (node packages/extension/runLegacySettingsTest.mjs). Flags: globalState sessionplane.legacySettingsImported.user; workspaceState ...workspace and ...folders (URI list, multi-root only). Finding: machine/window-scoped new keys (remoteImageHosts, providerProfiles, etc.) reject folder-level writes; failure is logged and the pass continues. Tests: extension 767 (757+10), others at baseline.

[9301883a-fea1-4c26-942f-6424d74368d2 / step-3b agent] Review fixes: scope table (machine/window/resource) skips incompatible writes; pass flag not recorded after a real failure; Extension Host runner uses temp HOME plus --use-mock-keychain and tightened kill check. DaemonClient config is read per request, no import-before-connect needed.

[9301883a-fea1-4c26-942f-6424d74368d2] Step 3b merged to main (worktree-agent-a38a2a46e0fe0f497 at 5b2d8c8). Review blocker fixed before merge: the Extension Host runner used the real home because DaemonClient ignores SESSIONPLANE_HOME (TASK-152); it now runs VS Code with a temp HOME plus --use-mock-keychain. The first temp-HOME runs (without the flag) raised a macOS 'Keychain Not Found' dialog, which the user cancelled; an orchestrator run with the flag, watched by the user, showed no keychain dialog. ~/.sessionplane confirmed absent after all runs. Orchestrator full suite on the branch: 85/75/259/1195/1349 (+5 skipped)/770, no failures; Extension Host test exit 0. Agent saw one unexplained 'did not record all three scopes' failure that then passed three times; the assertion now prints the flags. Memory: systemArchitecture.md gains a Legacy settings import paragraph. Next: step 5 (user-facing text and docs, plus SessionOrigin 'vsagent' to 'sessionplane').

[9301883a-fea1-4c26-942f-6424d74368d2] Step 5 merged to main: 5b (worktree-agent-aff261ef71ff139bb at f00baf0, docs/scripts/.github/spikes text, verify-cloud VSIX and screenshot names) and 5a (worktree-agent-a049d9bc7ce15a54b at 35d3265, packages text, log lines, markdownDescriptions, Codex clientInfo, SessionOrigin 'vsagent' -> 'sessionplane'; the origin value is computed at publish time and never persisted). Orchestrator checks: 5a every changed line is a pure name swap; build passes; counts identical to main (85/75/259/1195/1349+5/770). 5b diff read in full; relative links resolve. No conflicts between the two. AGENTS.md retitled on main. User decisions: both LICENSE files use 'SessionPlane contributors'; rename the E2B template vsagent-verify to sessionplane-verify and rebuild it; rename the webview harness mock project to a neutral demo name. These three go to a follow-up brief (5c). Remaining intentional vsagent references: GitHub repo URLs (step 6), legacy migration code and tests, transcript scrub logic matching the literal name, recorded fixtures.

[9301883a-fea1-4c26-942f-6424d74368d2] Step 6 done. 6a merged (repository URLs -> joshwand/sessionplane); 6b memory pass committed on main as 290161a (22 files, design renamed to sessionplane-plan.md). User renamed the GitHub repo; origin set to git@github.com:joshwand/sessionplane.git and reachable (local main not pushed). Old E2B template vsagent-verify deleted; sessionplane-verify is the only template. Orchestrator full run on main: build passes; 85/75/259/1195/1349 (+5 skipped)/770, no failures; sessionplane-0.5.0.vsix packaged (2.3 MB). User uninstalled joshwand.vsagent, installed the VSIX and reported success. Verified on the machine: ~/.vsagent is gone and ~/.sessionplane holds the migrated state (read-state, task-registry, model-shortlist, profile-fallback-history, jobs); the running daemon (pid 53737) is joshwand.sessionplane-0.5.0/dist/daemon.mjs; user settings.json now has sessionplane.codex.defaultModel, sessionplane.defaultPermissionMode and sessionplane.providerProfiles alongside the old vsagent.* entries; joshwand.vsagent is listed in VS Code's .obsolete. Remaining intentional vsagent references: migration code and tests, transcript scrub logic, spikes/agent-host/probe.mjs clientInfo, historical memory/backlog records.

[9301883a-fea1-4c26-942f-6424d74368d2] User registered sessionplane.sh (2026-12-01). Not yet referenced anywhere in the repo (no homepage field, README link or site).
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-29T07:52:32Z

---

executor: claude
session: 9301883a-fea1-4c26-942f-6424d74368d2
starting: recording the chosen name (SessionPlane) and drafting the rename plan

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[9301883a-fea1-4c26-942f-6424d74368d2] Renamed the product from vsagent to SessionPlane before the public flip. The user chose the name for its editor-neutral, descriptive sense (a control plane for coding-agent sessions) and for domain availability (.io/.sh/.ai/.dev/.app free; .com taken; not registered yet). Applied in sequenced, reviewed worktree steps: workspace packages @sessionplane/*; daemon state dir ~/.sessionplane, SESSIONPLANE_* env vars and runtime prefixes with a clean break; a one-time daemon migration of ~/.vsagent that refuses while anything from the old install is alive and reports the reason in VS Code; extension ID joshwand.sessionplane with displayName 'SessionPlane for Visual Studio Code' and sessionplane.* commands, settings, views and URI schemes; a one-time per-scope import of vsagent.* settings; product text, the SessionOrigin wire value, LICENSE holder, E2B template sessionplane-verify; repo URLs and the GitHub repo rename. Extension-scoped globalState, secrets and webview localStorage (pinned/archived sessions, provider keys, prompt history) were dropped by user decision. Verification: full suite on main with no failures, packaged VSIX installed by the user, state and settings migration confirmed on the real machine. Docs updated: systemArchitecture.md, repoStructure.md, theTechContext.md, projectScope.md, productContext.md, daemon-lifecycle.md (legacy migration section) and the other affected designs; sessionplane-plan.md replaces vsagent-plan.md. Follow-ups not started: TASK-152 (extension ignores SESSIONPLANE_HOME), TASK-42 (Sidebar clock midnight flake), domain registration, pushing main to the renamed remote.
<!-- SECTION:FINAL_SUMMARY:END -->
