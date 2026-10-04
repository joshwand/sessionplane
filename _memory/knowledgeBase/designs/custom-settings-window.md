# Custom settings window

Implemented under TASK-67, limited to provider setup and environment variables.
Existing native settings, secret commands, and the per-session SettingsPanel remain
separate surfaces. The custom panel uses the same persisted settings and credentials.

The expansion below is approved for implementation under TASK-113, TASK-114 and
TASK-89. The host contracts for defaults/advanced profile edits and the runtime
machine-local profile filtering are integrated. Their new forms and model catalog
consumers remain in implementation; the complete UI below is the target behavior.

## Approved complete settings surface

The custom window covers every vsagent-owned setting, including settings currently
available only through native Settings or JSON. It does not edit the Claude or Codex
CLI configuration files. Existing persistence, scope resolution and launch behavior
remain authoritative.

### Navigation and coverage

Keep one navigation column with Session defaults, Providers and Environment.
Session defaults contains clearly labeled Claude and Codex groups, followed by the
shared permission setting. Each agent group offers **CLI authentication** as the
first default-provider choice, its CLI-auth model default, and an ordered fallback
profile list. An empty model is labeled **Use CLI default**. Explain that selecting
a provider profile uses that profile's primary model. The Anthropic API profile is
an endpoint/key configuration, separate from Claude CLI authentication.

| Setting | Custom control | Allowed scopes |
| --- | --- | --- |
| `claude.defaultModel`, `codex.defaultModel` | Searchable model selection and manual ID | User, workspace, folder |
| `claude.primaryProfile`, `codex.primaryProfile` | CLI authentication or compatible profile | User, workspace |
| `claude.fallbackProfiles`, `codex.fallbackProfiles` | Add, remove and reorder profiles | User, workspace |
| `defaultPermissionMode` | Shared permission selector with effective value | User, workspace, folder |
| `providerProfiles` | Existing forms plus advanced fields below | User, workspace |
| `env`, `envSecrets` | Existing plain/secret environment editor | User, workspace, folder |
| Profile visibility | Enable/disable on this machine | Machine-local only |

Advanced profile controls cover per-agent endpoints, the Anthropic credential
variable, catalog IDs/display names/canonical mappings, and the existing explicit
OpenAI-compatible discovery configuration and optional URL. Keep these inside the
custom window, with validation and preservation of unknown fields. Do not replace
the ordinary profile form with a general JSON editor. Keep native Settings/JSON as
an alternate entry point, not a requirement for supported configuration.

Each form uses explicit Save/Discard, shows inherited values, and can remove the
selected scope's override. Folder scope exposes model defaults, shared permissions
and general environment; window-scoped profile and fallback controls are unavailable
there. A workspace/folder permission value cannot raise the user's permission
level. Show both a requested value and its effective clamped value when they differ.
Fallback editing does not claim that automatic fallback is wired into creation or
resume; its existing runtime integration gap remains separate work.

### Model lists

All settings model selectors consume daemon-owned catalogs through the extension
host. CLI-auth defaults use the corresponding unprofiled Claude or Codex model list,
never an arbitrary session's list. The current `models.list` request has no explicit
provider parameter, so settings needs an additive provider-selecting request path
which preserves existing session callers and catalog isolation. Listing models must
not create a conversational session or send a prompt.

Profile primary/subagent selectors consume endpoint discovery through the daemon's
`ModelDiscoveryService`, retaining shipped and manually configured entries as a
fallback. This service currently has no server/RPC wiring; TASK-89 is the existing
settings consumer task, and the missing discovery wiring and provider adapters must
be completed as separate bounded deliverables. Do not substitute CLI-auth catalogs
for endpoint catalogs or label shipped entries as a successful live refresh.

Offer searchable model selectors and Refresh. Preserve saved/manual IDs even when
they disappear from a catalog. Refresh changes available options only, never saved
defaults, profile definitions or canonical mappings. Discovered choices retain the
discovery service's canonical policy when explicitly saved. Surface loading,
unavailable, authentication failure, timeout, unsupported discovery, and stale cached
results where the source can distinguish them. Credentials remain in the extension
host/daemon request path and never enter webview snapshots or catalog caches.

### Machine-local profile visibility

An **Enabled on this machine** control applies to built-in and custom profiles.
Default to enabled for backward compatibility; do not guess credential availability
or automatically disable profiles. Persist the disabled IDs in an unsynced,
machine-scoped setting. Workspaces cannot override that setting. Keep disabled
profiles listed in Settings with a Disabled label and a re-enable action.

Disabling affects selection of new profiles, not the validity of saved definitions.
Filter new-session provider menus, composer switch choices, and default/fallback
addition menus consistently. Preserve a session's current profile label and allow
existing sessions to resume with their recorded profile. Do not delete credentials,
change an active runner, or silently switch to another endpoint.

For a profile referenced as a configured primary or fallback in the available
scopes, require the user to remove that reference before disabling it, with links
to the relevant defaults form. If a pre-existing or externally edited setting
references a disabled profile, retain and visibly flag the reference; require
re-enabling or an explicit replacement when creating a session. Never silently
treat a disabled primary as CLI authentication. The reference guard and preservation
of existing sessions are approved behavior.

### Delivery and verification

Delegate implementation in isolated worktrees with one verified deliverable per
brief: defaults host/contracts, defaults UI, advanced profile fields, machine-local
visibility, provider-selecting CLI catalog access, discovery wiring/adapters, and
settings catalog UI. Sequence agents touching shared settings files. Commit each
verified increment, review it, and independently run integration verification before
merging. Keep this approved section distinct from the implemented specification
below until the corresponding behavior lands.

Verify setting coverage against the extension manifest and profile resolver; scope
inheritance/reset, permission clamping, stale edits, storage errors and disabled
references; catalog isolation and saved/manual selections; and light/dark/narrow
browser interactions. Full build and workspace tests are integration checks, not
inner-loop checks. Reconcile architecture and component designs at completion.

## Outcome and scope

A user can choose a provider, paste an API key, select a model, and save. Adding an
environment secret requires only a variable name and its value. Common setup does
not require JSON or manually named secret references.

One **vsagent Settings** editor tab contains **Providers** and **Environment**.
Open it through **vsagent: Open Settings** or a gear action in the sessions sidebar.
Reopening focuses the existing tab in that window. Native settings descriptions link
here for profile and secret setup.

Use ordinary forms and a reusable environment table, with VS Code theme colors,
keyboard access, visible labels, and inline errors. Reuse existing configuration,
profile resolvers, and SecretStorage. No new settings database or generic form engine.

## Presentation

Follow VS Code settings conventions. A single compact navigation column contains
provider entries and the general Environment section; do not nest a second provider
sidebar inside the settings content. Narrow editors use a compact section switcher
and provider selector. Keep the scope control visible and label inherited values.

Use the editor font, small standard controls, flat surfaces, and VS Code input,
dropdown, checkbox, list, button, focus, and validation theme colors. The settings
entry owns these styles independently of chat styling. Keep labels and controls
aligned with readable space between environment variable names, values, and actions.
Long names and values must remain usable without horizontal page scrolling.

Group connection settings, models, credentials, and environment values clearly.
Save is the primary action; secondary actions are visually quieter. Manual model
entry and advanced configuration are disclosed on demand. Environment row editing
keeps variable/value fields, the inline Secret toggle, and Save/Cancel together.
Keyboard focus, disabled controls, and selected navigation remain visible in light,
dark, and high-contrast themes.

## Providers

List built-in and custom profiles with supported agents and credential status.
Selecting a profile opens its form; **Add provider** offers a preset or Custom.

Common fields are display name, supported agents, endpoint, primary model, and
subagent model. Prefill preset values. Custom providers also specify the credential
environment variable. Generate a unique, stable profile ID on creation; changing the
display name does not change it. The subagent selector initially uses the primary
model but saves an explicit model ID, as the current resolver requires.

Offer known catalog models and manual model IDs. A manually entered ID gets a catalog
entry with the same canonical ID unless an existing entry is available. Do not infer
cross-provider equivalence. Per-agent endpoint overrides, canonical model mappings,
and other uncommon fields remain accessible through **Advanced: Edit JSON**.
Preserve those fields when saving the form.

The API key field accepts a value directly, masked by default. Existing credentials
show **Key saved**, **Using environment variable NAME**, or **Key not configured**,
with **Replace** and **Remove** actions. Only claim environment availability that the
host can verify. Never load a stored key into the form. Leaving the key unchanged
preserves it. Label keys **Shared across workspaces using this profile** because
existing storage is keyed by profile ID.

**Save profile** validates and saves configuration. If a key was entered, store it
as a separate step after the configuration succeeds. Report both outcomes: a failed
key write leaves the profile saved with a visible retry action, not a misleading
all-or-nothing success. Existing-profile key replacement/removal can save immediately.
No rollback framework or automatic connection test is needed.

A separate **Use as default for Claude/Codex** action changes the existing primary
profile setting after the profile exists. It is not part of saving a profile.

Built-ins offer **Reset overrides**; custom profiles offer **Delete**. These remove
only the selected scope's configuration. If that reveals an inherited definition,
say so. If defaults or fallbacks reference a profile that would disappear, explain
what must be changed and link to native Settings before allowing deletion. Do not
silently delete the shared key or stop running sessions.

Each profile includes the same environment editor as the general Environment section.

## Environment

| Variable | Value | Actions |
| --- | --- | --- |
| REGION | us-east-1 | Edit / Remove |
| GITHUB_TOKEN | Secret saved | Replace / Remove |

**Add variable** asks for name, value, and a **Secret** toggle. Secret mode masks the
input. Saving creates the reference automatically. Existing references work without
migration; missing values show **Secret missing** and **Set value**.

Each row has its own Save/Cancel operation. Variable names follow existing validation;
plain empty values are allowed, secret empty values and NUL characters are rejected.
Secret values retain meaningful whitespace. No duplicate variable names within a layer.

To save a secret, write it under a fresh reference, then save the configuration mapping.
If mapping fails, retain the old mapping and report failure; remove the new unused key
when possible. Replacements also use a fresh reference so legacy shared references
are not altered unexpectedly. Removing a row unlinks its configuration entries;
cleanup of old unreferenced keys is deferred.

A secret reference takes precedence over a plain entry with the same name. Show that
case with a short explanation. An explicit save of a plain or secret value removes
the opposite local representation. Changing secret to plain requires entering a new
value; stored secrets are never copied into plaintext settings.

Explain that changes apply on the next runner start/restart. Running sessions retain
their environment. Profile variables override general variables, and provider-managed
values take precedence as they do today. No live launch preview is required.

## Scope and edits

Default to **User**. Providers also support **Workspace**; general environment also
supports individual open workspace folders. Profile environment follows its profile's
scope. Do not introduce new repository scopes or read unopened repositories' settings.

In a remote window (`vscode.env.remoteName` set: WSL, SSH, dev container,
Codespaces), a User-scope write with `ConfigurationTarget.Global` can land in the
remote machine's settings file (for WSL, `~/.vscode-server/data/Machine/settings.json`)
rather than the local user `settings.json`. The public API exposes only the merged value, so the
panel cannot say which file holds it. The settings snapshot carries `remoteName`, the
scope option reads "User / Remote (<name>)", and a note while User is selected points
to "Preferences: Open Remote Settings (JSON)".

Edit the selected scope's own values. Show inherited entries separately as read-only,
with their source and **Override here**. Removing an override reveals inheritance;
it does not suppress the inherited value. Preserve unrelated entries and unknown fields
when updating a settings object. Do not copy effective merged profiles into settings.

Keep edits confined to a profile form or environment row. Save/Cancel is explicit;
switching away from an edited form within the panel asks to save or discard. No
special editor-close interception, draft recovery, or persistent secret drafts.
Clearly mark unsaved edits; closing the tab discards them. This tradeoff permits an
ordinary webview panel without a custom document lifecycle.

Refresh clean forms on relevant external changes. If the edited configuration or
credential changes while a form is dirty, require reload before saving it. Compare
the relevant baseline again before writing; do not overwrite unrelated changes.
A simple per-form baseline is sufficient; no generic revision protocol or merge UI.
Separate writes report partial success honestly. No cross-window transaction guarantee.

## Data model

Keep the existing persisted format. These are the relevant fields, not a new schema
or a requirement to redefine existing TypeScript types.

| Data | Existing storage | Meaning |
| --- | --- | --- |
| Profile definitions | `vsagent.providerProfiles[profileId]` | Built-in overrides or custom definitions |
| Plain variables | `vsagent.env` or profile `env` | Variable name to literal value |
| Secret variables | `vsagent.envSecrets` or profile `envSecrets` | Variable name to secret reference |
| Provider key | SecretStorage key `profileId` | Trimmed nonempty API key |
| Environment secret | SecretStorage key `vsagent.environment.` + reference | Exact secret bytes |
| Primary provider | `vsagent.claude.primaryProfile` / `vsagent.codex.primaryProfile` | Profile ID; empty means CLI login |

A profile definition contains:

```ts
interface StoredProfileFields {
  displayName?: string;
  baseUrl?: string;
  harnesses?: ('claude' | 'codex')[];
  credentialEnvVar?: string;
  noAuth?: boolean;
  primaryModel?: string;
  subagentModel?: string;
  catalog?: { id: string; canonical: string; displayName?: string }[];
  env?: Record<string, string>;
  envSecrets?: Record<string, string>;
  // Advanced fields remain editable through JSON and are preserved by the form.
  harnessBaseUrl?: Partial<Record<'claude' | 'codex', string>>;
  anthropicCredentialVar?: 'ANTHROPIC_API_KEY' | 'ANTHROPIC_AUTH_TOKEN';
}
```

Fields can be absent in stored overrides. A resolved custom profile requires a name,
endpoint, supported agents, nonempty catalog, and both primary and subagent model IDs
in that catalog. The credential variable is optional: when blank or absent,
`effectiveCredentialEnvVar` in `protocol/providers.ts` selects a per-agent default
(Claude: the profile's `anthropicCredentialVar`, else `ANTHROPIC_AUTH_TOKEN`; Codex:
`OPENAI_API_KEY`). That effective name drives the ambient-environment fallback, the
Codex `env_key`, and credential status text; the form shows the default as the empty
field's placeholder, and a blank value is not stored. A profile with `noAuth: true`
(for example a local proxy without authentication) ignores the credential; the form's "No
authentication required" checkbox hides the credential and API key fields, no key is
read or stored, and the daemon sends the `NO_AUTH_CREDENTIAL_PLACEHOLDER` constant
from `protocol/providers.ts` as the Claude bearer token (clearing `ANTHROPIC_API_KEY`)
or in the Codex `env_key` variable, defaulting to `VSAGENT_NO_AUTH_TOKEN` when none is
named. Credential status for such a profile is `none` and is never reported missing. Reuse current validation. Profile IDs are map
keys; they must not collide with the environment-secret key namespace. Catalog model
IDs and canonical IDs must each be unique within a profile.

New environment references are opaque, host-generated names such as `managed-<uuid>`.
The scope and profile owning a reference are determined by its settings location;
there is no separate reference registry. Accept existing reference names unchanged.
For example, settings contain:

```json
{
  "vsagent.env": { "REGION": "us-east-1" },
  "vsagent.envSecrets": { "GITHUB_TOKEN": "managed-<uuid>" }
}
```

The token itself is stored only under `vsagent.environment.managed-<uuid>`.

The panel needs concrete profile and environment-row data: editable local values,
inherited entries, credential presence, and errors. Form state holds original values,
edits, dirty state, and save status. Do not build generic field provenance, typed
patch algebra, or effective-launch snapshot abstractions.

Use a small set of concrete host messages: load settings, save/reset/delete profile,
set/remove provider key, save/remove environment variable, and set primary profile.
Each mutation includes its scope and profile/variable identity as applicable, plus a
request ID. Responses carry success or a safe validation/storage error and refreshed
affected data. The host retains baselines for open forms and validates every target;
it accepts neither arbitrary configuration paths nor arbitrary SecretStorage keys.

The extension host owns persistence and validation. The webview sends newly typed
secrets only when saving; snapshots return credential status, never stored values.
Do not log secret submissions or persist them in webview state, localStorage, or
recovery files. Clear secret inputs on save/cancel. Launch-time resolved secret values
remain outside the settings display model.

Existing sources: `packages/protocol/src/providers.ts` and extension modules
`profile-preferences.ts`, `environment-settings.ts`, `profile-secrets.ts`.

## Deferred

Custom Session defaults UI (models, permissions, fallback ordering); comprehensive
advanced-profile forms; effective launch previews; connection tests/model discovery;
OAuth; remote/browser settings; new scopes or credential isolation; live profile
switching; automatic runner restarts; secret-vault management; import/export;
transactional saves and persistent drafts. Native Settings/JSON remain available for
these existing settings. No changes to fallback runtime behavior are part of this work.

## Acceptance

1. Configure a preset or a basic custom provider, enter a key, select models, and
   make it the default without JSON or secret-reference commands.
2. Add, replace, and remove general or profile environment values through the same
   table; stored settings contain references rather than secret bytes.
3. Existing profiles, advanced fields, and secret references survive editing. Missing
   secrets and invalid configuration produce actionable errors.
4. Scoped edits preserve unrelated settings and inheritance. External changes cannot
   knowingly be overwritten by a stale form.
5. Failed configuration/key writes show accurate outcomes and allow retry. No saved
   secrets reach snapshots, logs, or persistent form state.
6. Keyboard operation, narrow layouts, light/dark themes, and masked entry work in
   the actual panel. Existing commands and running sessions retain their behavior.

## Implementation boundaries

`SettingsPanel` owns the singleton editor, scoped VS Code configuration adapter,
configuration/credential refresh subscriptions, and response ordering.
`SettingsService` owns validation, sparse configuration writes, secret operations,
and bounded host-held conflict baselines. It serializes mutations within the panel;
separate VS Code windows are not a transaction boundary. Baselines compare the
relevant profile or environment row, including credential changes, without returning
secret values or fingerprints to the webview.

The React settings entry owns transient provider drafts and reuses
`EnvironmentEditor` for general and profile values. Folder scope displays only the
general environment editor. Native descriptions and the sidebar gear open the same
panel. Built-in presets are always listed; Add provider can select one for an override
or start a custom definition.

General environment saves update the existing plain and reference settings separately.
If the second write fails, the service attempts to restore the first setting. A failed
restoration is reported as a partial save requiring reload. Unpublished managed secrets
are removed best effort; old unreferenced secrets are retained. Deletion checks primary
and fallback references in available scopes and leaves shared credentials intact.

Automated host and component tests cover persistence failures, scope preservation,
conflicts, and panel interaction. Browser fixtures exercise the production components
with synthetic data. A browser fixture is not a live provider connection test or an
end-to-end check of VS Code SecretStorage.
