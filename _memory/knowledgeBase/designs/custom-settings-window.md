# Custom settings window

Status: proposed scope for discussion, 2026-09-08. TASK-67.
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
variable, primary model, and optional subagent model. Generate a stable profile ID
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
