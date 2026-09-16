# Choosing a provider profile per session

Status: partially implemented; reconciled 2026-09-16 against merged source and
TASK-31/31.4/31.5/31.6/31.7, TASK-44 and TASK-53. Written 2026-08-30.
Creation selection and the active-profile chip exist. Manual switching remains
unimplemented; quota fallback has daemon support but incomplete client integration.

Alex approved both creation-time selection and manual live switching on 2026-08-30.
The latter remains authorized scope under TASK-31.7, not a new proposal for approval.

## Implemented creation and display

`packages/extension/src/agent-profile-picker.ts` builds one picker grouped by Claude
and Codex. The CLI-auth row comes first (TASK-53), superseding the original plan's
settings-primary-first ordering. Eligible configured profiles follow, with the
configured primary labelled default. Profile rows show their model; the CLI-auth
row still lacks the model display required by TASK-31.5 AC3.

A missing profile credential prompts for a key and stores it through SecretStorage;
cancelling returns to the picker. Scoped session/profile environment credentials
also count as available (TASK-44). The choice does not rewrite profile preferences.
`extension.ts` resolves the target cwd before the picker, applies its configuration
scope, sends the selected profile/secret/model and launch environment to
`sessions.create`, and records the selected ID through `SessionProfiles`. Resume
re-resolves that ID from current configuration and SecretStorage.

`SessionHeader.tsx` shows `Session.activeProfileId` and the latest `profileHistory`
entry. Preset IDs resolve to display names; custom IDs fall back to the ID because a
custom display name is not carried on the session wire record. The chip is hidden
for unprofiled sessions. Daemon fallback metadata persists the active primary even
when no fallback has occurred, so the chip can survive daemon restart (TASK-31.6).

## Launch environment and fallback boundary

The extension resolves `vsagent.env`/secret references and per-profile environment
settings using the session's available VS Code resource scope. Repositories outside
open workspace folders do not have their `.vscode/settings.json` independently read.
Secrets are supplied for launch, not stored in session/profile-history files.
Daemon `provider-profile.ts` applies ambient → session → profile → provider-derived
environment precedence. Claude's subagent model environment is supported; Codex's
subagent model designation remains data-only rather than using an unverified config
key.

The daemon supports ordered `profileFallbacks`, structured quota classification,
compatible primary/subagent model translation, guarded runner replacement and turn
replay. Session environment survives replacement. **The extension does not yet
populate `profileFallbacks` on create/resume.** Parsing fallback settings alone does
not enable fallback for UI-created sessions. TASK-31 tracks secure resolution and
client wiring; TASK-31.4/TASK-32 retain real exhausted-key acceptance work.

TASK-31.5 remains In Progress: model text is absent for the CLI-auth row, and tests
of the persistence primitives do not prove that the actual creation closure stores
the picked profile end to end. These are acceptance gaps, not a claim that creation
selection is absent. TASK-31.6 is Done. No statuses were advanced by this review.

## Live switch: proposed profile picker beside the model picker

The remainder of this section is the unimplemented TASK-31.7 design. There is no
`profiles.set` RPC or composer profile selector in the current implementation.
Original source line numbers below describe the design-time code, not stable links.

`ComposerPickers` (`webview/src/ComposerToolbar.tsx:169`) already renders a model
`<select>` and a permissions `<select>` wired through `bridge.ts` to RPC `models.set`.
A third `<select id="profile-select">` follows that pattern exactly, populated from a
new `{ type: 'profiles', profiles }` message the extension pushes alongside the
existing `{ type: 'models' }`, listing only profiles serving that session's agent plus
an unprofiled row, with the current one selected from `session.activeProfileId`.

Changing it posts `{ type: 'setProfile', profileId }`. The extension resolves the
profile and its secret (`resolveProfileCredential`), calls a new RPC, and on success
updates `sessionProfiles.set` so a later restart re-resolves the new profile rather
than the one the session was created with.

The two pickers differ in cost, and the UI should say so rather than pretending they
are peers. `models.set` changes the model for subsequent turns on the same runner. A
profile change cannot: base URL and credential are process environment, so the runner
has to be stopped and reattached. That makes the switch:

- **Disabled while the session is running.** The quota path can restart mid-turn
  because it owns the failure and replays the buffered turn; a user-initiated restart
  mid-turn would discard output the user is watching. The `<select>` is disabled
  unless the session status is idle, with a `title` explaining why, matching how the
  existing pickers already disable when there is no session.
- **Announced in the transcript.** The switch appends a `ProfileSwitchRecord` with a
  `statusDetail` naming it as a manual switch, so the session's `profileHistory` reads
  the same whether the daemon or the user moved it.

### Protocol and daemon

A new RPC beside `models.set` in `rpc.ts`:

```ts
'profiles.set': {
  params: {
    sessionId: string;
    profile?: ProviderProfile;      // absent means run unprofiled
    profileSecret?: string;
    profileFallbacks?: ProfileFallbackParam[];
  };
  result: { session: Session };
};
```

Daemon-side the work is a refactor before it is a feature. `handleQuotaFailure`
(`server.ts:~1750`) already contains the whole switch sequence: guard against a
concurrent switch, bump `runnerEpoch` before any await, append the history record,
write `profileFallbackStore`, move `profileChainIndex`, stop the old runner, attach a
new one, replay the buffered turn and flush pending sends. Everything from the history
record onward is common to both callers and factors into one `switchProfile(sessionId,
entry, statusDetail)`. `handleQuotaFailure` keeps what is specific to it: classifying
the error, choosing the next entry via `nextFallbackEntry`, and the exhaustion message.
The manual path instead installs a chain through `applyProfileChain` and switches to
its head.

Three details the manual path has to decide that the quota path never faces:

- **Which model the new runner starts on.** The quota path insists on translating both
  the live primary and subagent models into the target's catalog by `canonical`, and
  skips a candidate that cannot serve both, so a Claude-model session never silently
  lands on GLM. A manual switch is an explicit instruction, so it translates where it
  can and otherwise falls back to the target's own `primaryModel`, saying so in the
  `statusDetail`. The picker's `detail` line shows the model the switch would produce,
  so this is visible before the click, not after.
- **What happens to the fallback chain.** The chain installed at creation is
  `[primary, ...fallbackProfiles]` from settings. After a manual switch it becomes the
  chosen profile followed by the configured fallbacks minus that profile, preserving
  their configured order. The user's choice is the new head, not an entry spliced into
  the middle of a chain they never asked to re-enter.
- **Switching to unprofiled.** Selecting the CLI-auth row clears the chain via
  `applyProfileChain(sessionId, undefined)` and reattaches with the `UNCONFIGURED`
  environment. There is nothing to fall back to, which is the same position every
  session was in before profiles existed.

Concurrency between the two callers is already handled: `quotaFailureInFlight` and the
epoch bump exist precisely so a second switch arriving during one in flight is dropped,
and a manual switch takes the same guard. A manual switch requested while a quota
switch is in flight is refused with a message rather than queued.

## Remaining work

- TASK-31: populate fallback entries on create/resume, resolving each entry's
  credentials and environment securely.
- TASK-31.4/TASK-32: real quota-exhaustion/fallback acceptance; synthetic RPC tests
  are not evidence of a real exhausted-key transition.
- TASK-31.5: CLI-auth model display and creation-path persistence verification.
- TASK-31.7: shared stop/reattach extraction, `profiles.set`, idle-only composer
  selector, visible manual-switch history and fallback-chain semantics described
  above. Coordinate the extraction with TASK-46 rather than implementing it twice.

Source owners: extension `agent-profile-picker.ts`, `profile-preferences.ts`,
`environment-settings.ts`, `session-profiles.ts`, `extension.ts`; daemon
`provider-profile.ts`, `provider-fallback.ts`, `profile-fallback-store.ts`, `server.ts`;
webview `SessionHeader.tsx`. TASK-67's custom settings window remains a separate
proposed design, not the current provider configuration UI.

## Open questions

- Should the creation picker remember the last agent+profile per project, MRU-style,
  rather than always sorting the settings default first? Cheap to add later on top of
  the same picker; deliberately not in the first cut.
- Is a keybinding worth contributing for `vsagent.newSession`, now that the pick
  carries more of the decision? None exists today.
- The composer already has two `<select>` elements. A third may crowd the toolbar at
  narrow widths; the visual spec in `sidebar-visual-spec.md` does not cover the
  composer, so this needs a look at real widths before implementation.
