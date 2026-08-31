# Choosing a provider profile per session

Status: design, not started. Written 2026-08-30.

Today a session's provider profile comes only from `vsagent.claude.primaryProfile` /
`vsagent.codex.primaryProfile`, read at creation in `extension.ts:607`. To run one
session on OpenRouter and the next on the Anthropic API you have to edit settings
between them, and once a session is running the only thing that can move it is the
automatic quota fallback in `server.ts` `handleQuotaFailure`. Nothing in the UI shows
which profile a session actually ended up on.

Decided with Alex, 2026-08-30: pick the profile as part of the existing agent
quick-pick at creation, and allow a manual switch on a live session from the composer
toolbar. Both, not one.

## Creation: one pick for agent and profile

`pickAgentProvider` (`extension.ts:947`) currently offers two hardcoded items, Claude
Code and Codex CLI. It becomes `pickAgentAndProfile`, returning
`{ provider, profile?, model? }` where an absent profile means "run on the CLI's own
authentication", exactly what an empty `primaryProfile` means now.

The list uses `QuickPickItemKind.Separator` rows for the agent names, so the items
themselves stay one line each rather than repeating the agent name N times:

```
Agent and provider for the new session
── Claude Code ──────────────────
   OpenRouter            default · anthropic/claude-opus-5
   Anthropic API         claude-opus-5
   My Gateway            no key stored
   CLI's own auth        whatever `claude` is logged in as
── Codex CLI ────────────────────
   Z.ai                  default · glm-4.6
   OpenRouter            openai/gpt-5-codex
   CLI's own auth        whatever `codex` is logged in as
```

Ordering within each agent: the settings-configured primary first, marked `default`,
so the flow stays a single Enter for anyone who never wants to think about this; then
the remaining profiles whose `harnesses` include that agent, in `PROVIDER_PRESETS`
order followed by custom ones; then the unprofiled row last. The `detail` line carries
the profile's resolved primary model, which is the thing you actually care about when
choosing.

A profile with no credential (neither SecretStorage nor its `credentialEnvVar`, per
`profileCredentialStatus`) stays selectable and is marked `no key stored`. Choosing it
opens the same password `showInputBox` that `vsagent.setProviderApiKey` uses and
stores the key before continuing; cancelling the box returns to the pick rather than
starting a session that is certain to fail on its first turn.

The choice applies to that session only. Settings remain the default for the next one;
there is no write-back. Whether the picker should instead remember the last choice per
project is left open below.

Downstream of the pick nothing new is needed: `createSession` already sets
`params.profile`, `params.profileSecret`, and `params.model`, and already records the
mapping through `sessionProfiles.set` (`extension.ts:611-636`) so a cold restart
re-resolves the same profile. The change is that those values come from the pick when
the user made one, and from `resolveProfilePreferences` when they took the default row.
`params.profileFallbacks` continues to come from settings, reordered as described under
the switch below.

`vsagent.newSessionInProject` inherits all of this unchanged, since it shares
`createSession`.

## Live switch: a profile picker beside the model picker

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

## Showing the active profile

`Session.activeProfileId` and `Session.profileHistory` already exist in
`protocol/src/types.ts:152-171` and the daemon already merges them onto every session
record it publishes (`server.ts:905`). Nothing in the webview reads either field, so
the badge is wiring rather than new plumbing.

`SessionHeader.tsx:155` gains a profile chip next to the existing model tag, showing
the profile's `displayName` and hidden entirely when `activeProfileId` is absent, since
an unprofiled session has nothing worth saying. Its tooltip carries the most recent
`profileHistory` entry, which is how a user finds out a quota fallback moved them:
today that switch is invisible unless you read the daemon log.

## Work breakdown

Five deliverables, in dependency order. The first three stand alone and ship the
creation half; the last two are the live switch.

1. `pickAgentAndProfile` in `extension.ts`, including the missing-credential inline
   prompt, plus its unit tests. Extension-side only, no protocol change.
2. `createSession` consumes the pick, falling back to `resolveProfilePreferences` for
   the default row.
3. Profile chip in `SessionHeader.tsx` reading `session.activeProfileId`, with the
   `profileHistory` tooltip.
4. Daemon refactor: extract `switchProfile` out of `handleQuotaFailure` with no
   behaviour change, verified by the existing fallback tests.
5. `profiles.set` RPC, the composer `<select>`, the `profiles` and `setProfile`
   webview messages, and the idle-only guard.

Partition by file: 1 and 2 touch `extension.ts` and must be sequential, 3 and 4 are
independent of them and of each other.

## Open questions

- Should the creation picker remember the last agent+profile per project, MRU-style,
  rather than always sorting the settings default first? Cheap to add later on top of
  the same picker; deliberately not in the first cut.
- Is a keybinding worth contributing for `vsagent.newSession`, now that the pick
  carries more of the decision? None exists today.
- The composer already has two `<select>` elements. A third may crowd the toolbar at
  narrow widths; the visual spec in `sidebar-visual-spec.md` does not cover the
  composer, so this needs a look at real widths before implementation.
