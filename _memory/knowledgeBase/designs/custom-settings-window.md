# Custom settings window

Status: proposed scope for discussion, 2026-09-08. Rechecked 2026-09-16: TASK-67
remains Pending Review; the custom window is not implemented. Existing provider
settings, environment-secret commands and per-session SettingsPanel are not this
proposed window.
User requested a scope/spec; implementation has not been authorized by this document.

## Problem and outcome

Provider profiles currently require editing nested JSON. Environment secrets require
inventing a reference, entering it in a misleading Settings field named Value, then
finding a separate command to store the actual secret. Both expose storage mechanics
as setup work.

A user should be able to choose a provider, paste an API key, pick a model, and save.
Adding a secret environment variable should require only its name and secret value.
Neither flow should require JSON or knowledge of secret references.

## Proposed first release

One **vsagent Settings** editor tab, with three sections:

| Section | Contents |
| --- | --- |
| Providers | Built-in presets, custom profiles, credentials, models, profile environment |
| Environment | Variables shared by sessions, with plain or secret values |
| Session defaults | Agent-specific provider/model defaults, fallback ordering, permission default |

Open through **vsagent: Open Settings**, a gear action in the sessions sidebar, and
**Manage providers…** in the new-session provider picker. Reopening focuses the
existing settings tab in that VS Code window. Picker entry opens Providers directly.
The native settings descriptions point users here for profile and secret setup.

Use VS Code theme colors, keyboard navigation, visible labels, inline validation,
and a layout that works in a narrow editor group. No separate OS window.

## Providers

Show built-in and custom profiles in a list with name, supported agents, and
credential state. Select a row to edit its form. Include **Add provider**.

The normal setup flow:

1. Choose a built-in preset or Custom.
2. Enter an API key directly in a masked field if needed.
3. Choose a default model from the known catalog, or enter a model ID.
4. Save. An optional **Use as default for…** choice sets the default for a supported
   agent; saving a profile alone does not change session defaults.

For built-ins, prefill endpoint and agent support. Put less common fields under
**Advanced**. Allow only overrides the existing profile model supports; do not
present an editable field that the resolver would ignore.

Custom profiles have display name, supported agents, base URL, credential environment
variable, primary model, and a subagent model defaulting to **Same as primary**. Generate a stable profile ID
from the name on creation, validate uniqueness, and keep it stable when the display
name changes. Advanced shows per-agent endpoint overrides, the Claude credential
variable choice, and a model catalog table (provider model ID, canonical model ID,
optional display name). Explain canonical IDs beside the table as the mapping used
to match models across providers. No raw JSON is required for any supported field.

Provide the same environment editor described below within each profile.

Credential state is explicit: **Key saved**, **Using environment variable NAME**, or
**Key not configured**. Environment availability is only claimed for a context the
extension can verify; do not claim to know an unseen daemon environment. Configuration
validation is not a successful authentication check.

For an existing key, show status plus **Replace** and **Remove**, without loading the
saved value into the form. A newly typed value can be revealed while editing. Leaving
the replacement field untouched preserves the existing key. Explain that removing a
stored key can expose an existing environment fallback.

Built-in profiles offer **Reset overrides**. Custom profiles offer **Delete**.
Deletion must identify configured defaults/fallbacks that reference the profile and
require those references to be resolved before saving. It does not stop live sessions.
Explain that sessions bound to a removed profile may require reconfiguration when
restarted. Removing a profile override does not silently erase a shared credential.

## Environment

Use one table for plain and secret variables:

| Variable | Value | Type | Actions |
| --- | --- | --- | --- |
| REGION | us-east-1 | Plain | Edit / Remove |
| GITHUB_TOKEN | Secret saved | Secret | Replace / Remove |

**Add variable** opens a row with variable name, value, and a **Secret** toggle.
Secret mode uses a masked input. Save stores the secret and creates its reference
automatically. Reference names never appear in the ordinary flow.

Existing references are recognized without migration. Missing references show
**Secret missing** with **Set value**. A stored value is never fetched into the
webview to populate bullets or to reveal it. Typed replacement secrets are transient.

Duplicate names within a layer are invalid. When both an existing plain entry and
secret reference name the same variable, show the effective secret and flag the
shadowed plain entry; do not silently discard it. Converting plain to secret moves
the entered value to secret storage and removes the literal on successful save.
Converting secret to plain requires typing a new plain value; no saved secret is
copied into settings automatically.

Removing a row removes its mapping at the selected scope. Updating or removing a
legacy shared reference must not change another scope/profile unexpectedly: use a
new reference for a scoped replacement, and retain legacy stored values on unlink.
New references must distinguish scopes and profiles. Garbage collection of unused
stored values is outside the first release.

Label this section **Applies when a session starts or its runner restarts**. Running
processes keep their environment. Profile environment overrides the general session
environment; provider-managed endpoint/authentication variables take final precedence.
Show a contextual explanation when a user entry will be overridden.

## Session defaults and scope

Default scope is **User**. Scope selector also offers **Workspace** and each open
workspace folder when the current section supports folder settings. The scope target
remains visible while editing. Do not offer unopened repositories as targets.

| Setting | Supported edit targets |
| --- | --- |
| Provider profiles, primary profile, fallback list | User, Workspace |
| General environment, default models, permission default | User, Workspace, open Folder |

Show inherited values with their origin and offer **Override here**. **Reset override**
removes only the selected scope's value and previews the inherited result. An empty
string environment value is a real value, not reset. The first release does not add
a new mechanism for suppressing an inherited environment variable.

Session defaults include a provider selector for each agent with an explicit
**Use CLI login** choice; a model selector with a provider-default option; and the
existing permission modes with their current meanings. Where a profile model
interacts with an agent default, show the effective launch choice using the existing
resolver rather than inventing a new precedence rule.

Preserve the existing restriction that workspace/folder permission defaults cannot
increase permissions above the user-level setting. Explain the effective result
beside a restricted selection rather than displaying a save that appears ignored.

Fallbacks use a compatible-provider list with Add, Remove, Move up, and Move down
controls. Reject duplicates and incompatible profiles. Label actual current support
honestly; configuring this list must not imply completion of TASK-31.4 or TASK-32.
Verify the launch wiring before deciding whether fallback editing ships enabled.

Secret storage itself is not partitioned by VS Code configuration scope. Existing
provider API keys are keyed by profile ID and can be shared across windows. First
release preserves that behavior and labels the credential editor **Shared key for
this profile**. Separate accounts use separate custom profile IDs. Independently
scoped provider credentials would be a distinct storage and migration decision.

## Saving and errors

Proposed behavior: explicit **Save** and **Discard** for the current form. Navigation
or scope changes with edits offer Save / Discard / Keep editing. Closing the editor
must protect dirty edits with equivalent behavior; implementation must verify a
supported host mechanism before committing to an ordinary webview panel.
Save pending, success, and failure states are visible. Save never starts a session.

Validate names, supported profile fields, model entries, and endpoint syntax before
writing. Use existing validation rules. Missing credentials can remain visible on a
saved incomplete profile; distinguish that from malformed configuration. Do not
make network requests or spend model tokens on Save.

Configuration and secret storage are separate writes. Save success means all required
writes completed. Stage a new secret before referencing it, retain the old usable
mapping until the configuration write succeeds, and clean up failed new writes when
possible. Replacement of a shared profile key needs compensating restoration on a
later failure. On partial failure, show what remains unsaved without echoing secrets.

Watch configuration and credential changes from other windows/native Settings.
Refresh clean forms; dirty forms show a conflict and require reload or an explicit
overwrite decision. Preserve unrelated settings and unknown profile fields when
editing a supported field. Invalid existing JSON/configuration gets a visible error
and a link to its source, never a silent reset to defaults.

## Compatibility and implementation boundaries

Keep current VS Code configuration keys and SecretStorage as sources of truth. No
second settings database, automatic migration, or writes to agent-owned config.
Existing JSON and commands continue working; the custom panel is the preferred UI.

Extension host owns reads, scope resolution, validation, and writes. Webview receives
display-safe settings and credential status. Secret submissions cross only the
necessary host message boundary and must not be logged, persisted in webview state,
included in diagnostics, or retained after save/discard. General session environment
resolution and launch behavior remain governed by TASK-44.

The implementation must decide and test the host surface needed for dirty-close
protection. Keep settings messages separate from per-session chat state. Reuse
existing profile and environment resolvers so displayed and launched values agree.

## Data model

The persisted configuration below describes the existing format. Panel snapshots,
drafts, and commands are proposed extension/webview contracts, not new daemon RPCs.
Types are illustrative; implementation should import existing protocol types for
agents, permission modes, catalog entries, and resolved profiles.

### Persisted configuration

Each supported VS Code target stores only its own overrides. Absence means inherit;
an explicit empty string has the meaning of its setting (CLI login for primary
profile, provider default for default model, a real empty value for plain env).

```ts
type Agent = 'claude' | 'codex';
type ProfileId = string;
type SecretReference = string; // name only, never credential bytes
type EnvironmentMap = Record<string, string>;

interface ModelCatalogEntry {
  id: string;          // endpoint-specific model ID
  canonical: string;   // cross-provider identity used for fallback matching
  displayName?: string;
}

// Partial for built-in overrides and inherited custom-profile definitions.
// The effective custom profile must satisfy all required ProviderProfile fields.
interface StoredProfileFields {
  displayName?: string;
  baseUrl?: string;
  harnessBaseUrl?: Partial<Record<Agent, string>>;
  harnesses?: Agent[];
  credentialEnvVar?: string;
  anthropicCredentialVar?: 'ANTHROPIC_API_KEY' | 'ANTHROPIC_AUTH_TOKEN';
  catalog?: ModelCatalogEntry[];
  primaryModel?: string;
  subagentModel?: string;
  env?: EnvironmentMap;
  envSecrets?: Record<string, SecretReference>;
}

// Actual keys in settings.json, not a new enclosing JSON object.
interface StoredSettings {
  'vsagent.providerProfiles'?: Record<ProfileId, StoredProfileFields>;
  'vsagent.env'?: EnvironmentMap;
  'vsagent.envSecrets'?: Record<string, SecretReference>;
  'vsagent.claude.primaryProfile'?: ProfileId | '';
  'vsagent.codex.primaryProfile'?: ProfileId | '';
  'vsagent.claude.fallbackProfiles'?: ProfileId[];
  'vsagent.codex.fallbackProfiles'?: ProfileId[];
  'vsagent.claude.defaultModel'?: string;
  'vsagent.codex.defaultModel'?: string;
  'vsagent.defaultPermissionMode'?: PermissionMode; // existing protocol enum
}
```

The profile ID is the map key; it is not duplicated in the stored definition.
Built-in identity comes from the preset catalog. Renaming a display name does not
change identity or credential lookup. The host retains the raw configuration object
including unknown fields; these types describe editable fields, not permission to
rewrite the whole object from a typed subset.

Resolved `ProviderProfile` requires `id`, `displayName`, `baseUrl`, nonempty `harnesses`,
`credentialEnvVar`, nonempty `catalog`, `primaryModel`, and `subagentModel`.
Both selected model IDs must exist in the catalog; model IDs and canonical IDs are
unique within it. The custom form supplies an explicit subagent ID when the user
chooses Same as primary. That is a saved value, not a new persistent linkage: the
form must make a later primary-model change's effect on subagent selection explicit.
For a manually entered model, propose its ID as the canonical ID and expose it for
editing; do not infer equivalence with differently named models on other providers.

Configuration resolution uses VS Code's object inheritance, followed by the existing
preset override/catalog merge and profile validation. Arrays are not merged by the
panel. Saving a field edits its target-layer path, never copies the entire effective
profile into that scope. Profile removal at a higher scope may expose a lower-scope
profile; Reset/Delete must preview that result.

### Secret storage and identity

| Kind | Settings value | Existing SecretStorage key | Stored bytes |
| --- | --- | --- | --- |
| Provider API key | Profile ID identifies the credential | `profileId` | Trimmed, nonempty API key |
| Environment secret | `envSecrets[variable] = reference` | `vsagent.environment.` + reference | Exact value, nonempty, no NUL |

New environment references are opaque host-generated UUID-based names. Allocate a
fresh name for each new mapping or replacement, so two scopes/profiles do not share
a key accidentally. The settings path supplies scope/owner identity; no separate
reference registry or embedded filesystem path is necessary. Accept existing human
reference names without rewriting them on read. Retain an existing reference when
the mapping is unchanged. Unlinking removes only the selected configuration entry.

Provider credentials remain shared by profile ID under the existing contract.
Generated custom IDs must avoid both existing profile IDs and the reserved
`vsagent.environment.` key prefix. Existing IDs that collide with the environment
secret namespace require a visible diagnostic and an explicit repair path rather
than automatic credential overwriting.

The host may resolve secret bytes only for a write/compensation or launch operation;
ordinary panel snapshots expose status only. No hashes of secret values are used
as browser-visible versions. Actual launch overlays remain ephemeral and never
become settings snapshots or saved session configuration.

### Scope and display state

```ts
type EditTarget =
  | { kind: 'user' }
  | { kind: 'workspace'; workspaceId: string }
  | { kind: 'folder'; workspaceId: string; folderUri: string };

type Origin = EditTarget | { kind: 'default' } | { kind: 'preset'; profileId: string };
type LocalValue<T> = { present: false } | { present: true; value: T };

interface FieldView<T> {
  local: LocalValue<T>;
  effective: T;
  origin: Origin;
  editable: boolean;
  explanation?: string; // e.g. permission clamp or model precedence
}

type CredentialView =
  | { state: 'stored'; shared: boolean }
  | { state: 'environment'; variable: string; availability: 'verified' | 'unknown' }
  | { state: 'missing' };

type EnvironmentValueView =
  | { kind: 'plain'; value: string }
  | { kind: 'secret'; state: 'stored' | 'missing' };

interface EnvironmentRowView {
  rowId: string; // opaque host handle, resolves owner/path on the host
  variable: string;
  value: FieldView<EnvironmentValueView>;
  shadowedPlainEntry: boolean;
  overriddenByProfile: boolean;
}

type FormTarget =
  | { section: 'provider'; scope: EditTarget; profileId: ProfileId }
  | { section: 'environment'; scope: EditTarget; profileId?: ProfileId }
  | { section: 'defaults'; scope: EditTarget };
```

Snapshots contain a form target, an opaque revision, field views, environment rows,
credential status, and structured diagnostics. Profile fields retain provenance
individually; merged maps need per-entry provenance. A profile has no single origin
that can honestly describe all its fields. Also include a read-only effective launch
preview (agent, profile/CLI login, model, permission mode, and safe warnings) produced
by the existing resolvers. Never put resolved secret environment values in it.

`workspaceId` and folder URI are host-issued identities, validated against the open
window at every operation. User scope maps to the current VS Code user configuration
target. A profile form rejects folder targets. The host retains both the selected
target-layer baseline and relevant inherited configuration for conflict detection.

### Drafts and save contract

```ts
type FieldEdit<T> =
  | { action: 'keep' }
  | { action: 'set'; value: T }
  | { action: 'reset' }; // delete selected override, then inherit

type SecretEdit =
  | { action: 'keep' }
  | { action: 'replace'; value: string } // submission only; transient
  | { action: 'remove' };

type EnvironmentEdit =
  | { action: 'setPlain'; variable: string; value: string }
  | { action: 'setSecret'; variable: string; secret: SecretEdit }
  | { action: 'reset'; variable: string };

interface SaveEnvelope<TChanges> {
  requestId: string;
  form: FormTarget;
  expectedRevision: string;
  changes: TChanges;
}

type SaveResult =
  | { requestId: string; status: 'saved'; revision: string }
  | { requestId: string; status: 'conflict'; message: string }
  | { requestId: string; status: 'invalid'; errors: FieldError[] }
  | { requestId: string; status: 'failed'; message: string;
      recovery: 'unchanged' | 'partial'; refreshRequired: boolean };

interface FieldError {
  fieldId: string;
  code: string;
  message: string; // host-authored; never echoes submitted secret values
}
```

Provider changes use a typed field-edit map over supported `StoredProfileFields`,
plus `SecretEdit` for the API key and environment operations. Defaults use typed
field edits for the existing default keys. Raw arbitrary settings paths and arbitrary
SecretStorage keys are never accepted from the webview. Create/delete/reset-profile
are explicit operations with the same revision check; a profile creation and its
optional default selection are one logical save with the same failure handling.

Environment operations target one variable within the declared owner and scope.
`setSecret/keep` preserves an existing reference and is invalid without one;
`setSecret/replace` allocates a new reference. `setSecret/remove` unlinks the selected
secret mapping; `reset` removes both local plain and secret entries, revealing any
inheritance. Set-plain and set-secret remove the opposite local representation on
successful save. Renaming a variable is a paired remove/add in one logical save;
the host can retain its old secret reference without exposing the value.

Draft state consists of baseline revision, typed changes, dirty field IDs, errors,
and save status. Draft secrets stay only in transient input/submission memory; do
not use webview persistence, localStorage, workspace state, or restoration backups
for them. A failed save may require re-entry of a secret after the input is cleared.
Other draft fields can remain for retry. Discard reloads the host snapshot.

Host-to-panel messages are snapshot, invalidation, and save-result; panel-to-host
messages are load and typed mutations with request IDs. A revision is an opaque
host token for the form's relevant configuration and credential event generation.
Before writing, reread the target and relevant inherited layers; stale revisions
return conflict. Credential changes invalidate status even when presence remains
unchanged. Serialize this host's saves and check external changes, but do not claim
cross-process atomicity: VS Code configuration and SecretStorage provide no shared
transaction. Recovery must follow the partial-save rules above and refresh actual
state rather than overwriting a concurrent edit during compensation.

### Example stored representation

After entering a plain region and a secret token, only this appears in settings:

```json
{
  "vsagent.env": { "REGION": "us-east-1" },
  "vsagent.envSecrets": { "GITHUB_TOKEN": "managed-<uuid>" },
  "vsagent.claude.primaryProfile": "openrouter"
}
```

The token lives under `vsagent.environment.managed-<uuid>` in SecretStorage. An
OpenRouter API key, if supplied, lives separately under `openrouter`. These keys
illustrate host persistence; the user only sees variable names and credential state.

Source anchors for implementation: `packages/protocol/src/providers.ts`,
`packages/extension/src/profile-preferences.ts`, `environment-settings.ts`,
`profile-secrets.ts`, `preferences.ts`, and the extension configuration schema.

## Deferred

Remote/browser settings management; provider account login/OAuth flows; live session
profile switching; restarting agents automatically after Save; model discovery or
paid connection tests; a separate secret vault browser; arbitrary repository scopes
(TASK-34); new quota/fallback behavior; JSON import/export; unrelated extension UI
preferences. Existing fallback configuration can be exposed without expanding its
runtime semantics.

## Acceptance scenarios for implementation

1. A new user configures a built-in provider with a key and model using only forms,
   then starts a session using that profile.
2. A custom provider with advanced fields and profile environment can be created,
   edited, and reloaded without JSON or loss of unknown existing fields.
3. A secret variable is added with name and value only. A test runner receives the
   exact value; settings contain only a reference and no secret appears in logs or
   saved webview state.
4. Existing literal values, valid references, missing secrets, and inherited values
   display accurately. Replacing a scoped secret does not alter another mapping.
5. Workspace/folder overrides and reset preserve existing precedence; the displayed
   effective model and permission choice agree with launch resolution.
6. Failed writes, external changes during editing, navigation, and editor closure
   cannot silently discard edits or report incomplete saves as successful.
7. Keyboard-only operation, narrow layout, and light/dark themes are verified in
   an actual browser/VS Code surface, including masked secret entry.
8. Existing native Settings/command workflows and already-running sessions continue
   to behave as before.

## Decisions for discussion

Recommended first cut: all three sections, explicit Save/Discard, existing shared
provider-key behavior, and no network connection test. These are proposals, not
recorded user approvals. The highest-impact scope choice is whether Session defaults
ships with Providers and Environment or follows in a second increment.

After scope agreement, split implementation into independently reviewable host
storage/scope, panel shell, environment form, provider form, and defaults form
deliverables. Assign concrete files and smaller checkpoints after inspecting the
chosen UI architecture; do not issue one agent brief for the entire feature.
