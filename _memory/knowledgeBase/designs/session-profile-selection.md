# Choosing a provider profile per session

Creation-time selection, the active-profile chip and manual live switching are
implemented. Live-switch acceptance and fallback integration remain under TASK-31.7. Quota fallback
has daemon support but incomplete client integration.

## Implemented creation and display

**New Session** chooses Claude or Codex and uses that agent's configured primary
profile and model. **New Session in Another Workspace** and **New Session Here**
use the same default behavior. Empty primary means CLI authentication. A missing,
disabled or incompatible default refuses creation with repair guidance. Configuration
is rechecked before launch; a changed default identity requires starting again.

**New Session with Provider…** (`sessionplane.newSessionWithProvider`) uses
`agent-profile-picker.ts` to offer explicit choices grouped by Claude and Codex.
Each enabled configured primary comes first, followed by CLI authentication and
other eligible profiles. Without an available primary, CLI authentication comes
first in this explicit picker. Profile rows show their model; the CLI-auth row
still lacks the model display required by TASK-31.5 AC3.

A missing profile credential (never the case for a `noAuth` profile) prompts for a key and stores it through SecretStorage;
cancelling returns to the picker. Scoped session/profile environment credentials
also count as available (TASK-44). The choice does not rewrite profile preferences.
`extension.ts` resolves the target cwd before the picker, applies its configuration
scope, sends the selected profile/secret/model and launch environment to
`sessions.create`, and records the selected ID through `SessionProfiles`. Resume
re-resolves that ID from current configuration and SecretStorage.

`SessionHeader.tsx` shows `Session.activeProfileId` and the latest `profileHistory`
entry. Preset IDs resolve to display names; custom IDs fall back to the ID because a
custom display name is not carried on the session wire record. The chip is hidden
for unprofiled sessions. The daemon projects the active profile for both solo profiles
and fallback chains on create, list, subscribe and status updates. Its profile metadata
store persists the ID without credentials, including for a solo profile, so the label
survives daemon restart. The record follows Codex thread-ID remapping. Resume installs
the supplied profile again; an explicit CLI-auth launch clears the previous identity.

## Launch environment and fallback boundary

The extension resolves `sessionplane.env`/secret references and per-profile environment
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

Claude failure diagnostics use the result's failure flag as well as its subtype:
an API failure can arrive with subtype `success` and `is_error: true`. Failed-result
text, or text from an explicitly error-marked assistant message when the result is
empty, reaches the session error banner and `daemon.log`. Available HTTP status,
SDK error code and harness failure subtype accompany the message or provide a
fallback. Ordinary assistant prose is excluded, and cached error text/code reset
on each send.

TASK-31.5 remains In Progress: model text is absent for the CLI-auth row, and tests
of the persistence primitives do not prove that the actual creation closure stores
the picked profile end to end. These are acceptance gaps, not a claim that creation
selection is absent. TASK-31.6 is Done. 

## Machine-local profile visibility

`sessionplane.disabledProviderProfiles` is a machine-scoped string array. Profile
resolution retains all definitions and saved primary/fallback references; selection
surfaces filter disabled IDs. New-session selection and the switch host reject
disabled IDs even if a previously displayed choice has become stale. Session
creation re-reads configuration after the picker closes.

The composer retains an unavailable row for a disabled current profile so its label
remains visible. Existing sessions resume their recorded profile. A disabled default
or fallback reference produces a repair warning rather than silently changing its
stored value or selecting a replacement endpoint. The settings control and reference
guard are specified in [custom settings](custom-settings-window.md).

## Live switch: profile picker beside the model picker

TASK-31.7 implements this section for profiles serving the session's own agent.
Implemented behavior and deviations from the original proposal:

- The RPC neighbour is `sessions.setModel` (there is no `models.set`). `profiles.set`
  refuses with `RpcErrorCodes.SessionNotIdle` when the runner is not idle or a
  switch is already in flight; the guard is claimed synchronously with that check.
- Picking a model on a session with no live runner does not resume it. The extension
  holds the pick (also when `sessions.setModel` answers `NotAttached` for a runner
  that has exited) and passes it as the optional `model` of `sessions.resume` on the
  next resume, normally the next send, so the first turn runs on it (TASK-97).
- `switchProfile` in `server.ts` is the shared stop/reattach path for quota and
  manual switches; it owns the in-flight guard and `runnerEpoch` bump. Sends,
  interrupts and task stops arriving during any switch (including to unprofiled)
  are queued and flushed like the quota path.
- `ProfileSwitchRecord.kind` is `'manual'` for user switches and absent for quota
  records.
- Model choice uses one shared `translateLiveModel` in `protocol/providers.ts`,
  called by both the daemon and the composer preview so the option `detail` equals
  the model the switch produces: canonical translation from the prior profile,
  then a direct id match in the target catalog, then the live id as a canonical,
  then the target's primary model.
- The extension (`composer-profiles.ts`, `chat-panel.ts`) pushes a `profiles`
  message with the unprofiled row plus profiles whose harnesses include the
  session's agent; profiles with unresolvable credentials are listed but
  disabled. On success it records the new id in `SessionProfiles` (cleared for
  unprofiled); on failure it re-sends the unchanged current id so the picker
  reverts. The picker is hidden unless at least one real profile exists.
- The extension's `resumed` set in `chat-panel.ts` can outlive the daemon's
  runner, because the daemon detaches a runner that errors or exits.
  `routeSessionUpdate` clears the entry on status `error` or `done`, and a
  `profiles.set` that answers `NotAttached` clears it, resumes, and retries once,
  as sends do (TASK-31.9).
- The extension does not pass `profileFallbacks`, because fallback resolution is
  not wired on create/resume either (TASK-31). After a manual switch the chain is
  therefore only the chosen profile until that wiring exists.
- Switching across agents (Claude to Codex or back) is TASK-31.8 and is not
  offered.

The original proposal follows.

`ComposerPickers` (`webview/src/ComposerToolbar.tsx`) already renders a model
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

- **Disabled while a turn is in flight.** The quota path can restart mid-turn
  because it owns the failure and replays the buffered turn; a user-initiated restart
  mid-turn would discard output the user is watching. The `<select>` is disabled
  while the status is `running` or `needs-input`, and for `unknown`, which can mean
  an external CLI owns the session. It is enabled for `idle`, `done` and `error`; the
  extension resumes a done session before switching, and an error is often the
  reason to switch. Its `title` explains that switching restarts the runner.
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
(`server.ts`) already contains the whole switch sequence: guard against a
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
- TASK-31.7: extension-side `profileFallbacks` for manual switches (shares the
  TASK-31 fallback-resolution gap) and a manual check in a running VS Code.
  TASK-46 should reuse `switchProfile` rather than extracting it again.
- TASK-31.8: cross-agent switching, with a context-transfer design still open.

Source owners: extension `agent-profile-picker.ts`, `profile-preferences.ts`,
`environment-settings.ts`, `session-profiles.ts`, `extension.ts`; daemon
`provider-profile.ts`, `provider-fallback.ts`, `profile-fallback-store.ts`, `server.ts`;
webview `SessionHeader.tsx`, `ComposerToolbar.tsx`; extension `composer-profiles.ts`, `chat-panel.ts`. The [custom settings window](custom-settings-window.md) edits the same provider configuration.

## Open questions

- Should the creation picker remember the last agent+profile per project, MRU-style,
  rather than always sorting the settings default first? Cheap to add later on top of
  the same picker; deliberately not in the first cut.
- Should `sessionplane.newSession` have a keybinding? None exists today.
- The composer now has three `<select>` elements. They share a shrink rule with a
  minimum width and ellipsis; real narrow-width appearance has not been checked in
  a running panel.
