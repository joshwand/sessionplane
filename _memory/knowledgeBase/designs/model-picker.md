# Model picker for large catalogs

Status: partly implemented. Catalog delivery and row metadata are implemented; the
shared combobox and shortlist are proposed. Execution is tracked under
the TASK-143 and its subtasks.

## Problem

A provider profile's catalog can hold hundreds of models once discovery is on (the
OpenRouter endpoint returns several hundred). Both model pickers are native `<select>`
elements, which cannot be navigated at that size:

- Settings (`packages/webview/src/settings/ModelPicker.tsx`): a search input filters a
  separate native `<select>`, beside a manual-ID field and a Refresh button.
- Composer (`packages/webview/src/ComposerToolbar.tsx`): a bare `<select>` over
  `ModelChoice[]` with no search.

The composer does not receive discovered models. For a profiled session the extension
(`postModels` in `packages/extension/src/chat-panel.ts`) posts the profile's configured
catalog (shipped and saved entries) and never calls `models.list`. Discovery results
reach only settings, through `models.discover`
(see [model catalog discovery](model-catalog-discovery.md)). The daemon's `models.list`
for a profiled session returns the harness-reported list, which the VS Code composer
does not use.

## Decisions

Approved by the user:

1. The composer can reach the profile's full resolved catalog (shipped, manual and
   discovered entries).
2. Both pickers use one shared searchable combobox in the webview. A VS Code QuickPick
   was rejected because the web client ([web and remote MVP](web-remote-mvp.md)) cannot
   use it.
3. The composer opens to a shortlist made of the current model, starred models and
   recently used models. Typing searches the full catalog. Stars can be toggled from
   either picker.
4. Rows show context length and pricing when the provider's metadata supplies them.
   Vendor grouping, if added later, uses provider metadata only and is never parsed
   from ID strings.
5. Stars and recents are stored by the daemon, keyed by profile ID (by provider for
   unprofiled sessions), so every client sees the same shortlist. They are usage state
   and stay out of `vsagent.providerProfiles`.
6. Unprofiled sessions use the same combobox. The shortlist view applies only when the
   catalog has more than `MODEL_PICKER_SHORTLIST_THRESHOLD` entries; below it the
   picker lists every model, as the native lists do today.

## Proposed behavior

### Catalog delivery to the composer

Implemented (TASK-143.1) in the extension. For a profiled session, `postModels` in
`packages/extension/src/chat-panel.ts` posts the configured catalog (shipped and saved
entries) at once, then calls `models.discover` with the profile and its SecretStorage
credential without blocking the caller, and replaces the list with the resolved
catalog. This works for running, finished and cold sessions alike, because the
extension always holds the profile and key.

- Rows carry `contextLength` and `pricing` when the entry has them (`composerModelRows`).
- A per-session generation counter plus the open-panel check discard a configured or
  discovered post that a newer request, a profile switch or a closed panel superseded.
- Switching profile from the composer re-runs `postModels` for the new profile; switching
  to unprofiled uses `models.list`.
- Failure or an empty result keeps the configured catalog; a profiled session never
  receives an empty list. The composer also keeps the current model pickable when the
  catalog omits it.
- Trust: discovery runs only when `SessionProfileAccess.credentialTrusted` returns true;
  an absent callback skips it. The extension allows it when the workspace is trusted or
  when neither workspace nor folder settings define any provider profile
  (`workspaceDefinesNoProfiles`). Untrusted profiles are never sent to discovery,
  because the daemon falls back to its ambient credentials when no key is supplied.
- Unprofiled sessions keep the harness-reported `models.list` path and its empty-list
  retry.

Unverified: whether each harness honors a discovered provider model ID through
`setModel` mid-session. The daemon passes any ID through (Claude SDK `setModel`; Codex
sends it on the next `turn/start`); this needs a live check with a real profile.

A daemon-side profile-aware `models.list`, for clients without the extension, exists
unmerged on branch `worktree-agent-af3e1feee87baca1c`; see the open question on profile
and credential ownership in [web and remote](web-remote-mvp.md) (TASK-16.4).

### Row metadata

Implemented (TASK-143.2). `ModelCatalogEntry` (protocol) and `ModelChoice` (daemon
runner interface, webview bridge, `models.list` result type) carry optional
`contextLength` (tokens) and `pricing` (`inputPerMillionTokens`,
`outputPerMillionTokens`, USD). Protocol exports the validators
`isValidContextLength` (positive, finite), `isValidPrice` (finite, non-negative; 0 is a
free model) and `parseModelPricing` (both prices valid, else none).

- OpenRouter: `context_length`, and `pricing.prompt` / `pricing.completion` converted
  from USD per token to per million and rounded to 12 significant digits. A pair with
  an invalid or negative (dynamic) price yields no pricing.
- OpenAI-compatible: context length from vLLM's `max_model_len` only; pricing is never
  read, since the OpenAI list shape defines none.
- Merge: per field, a valid discovered value wins and the profile's existing entry
  fills in only when discovery reports none.
- Validation: the daemon's `models.discover` schema rejects malformed metadata; the
  extension's profile parser and settings service drop a malformed field and keep the
  entry, so a hand-edited value cannot make discovery fail.
- Choosing a model in settings saves only `id`, `canonical` and `displayName`;
  provider metadata is never written to user settings.

Not yet done: the settings picker lists a saved entry in place of the live one, which
hides live metadata (TASK-143.3).

### Shared combobox

One webview component replaces both native selects:

- a text input that filters by ID and display name, with the list virtualized so
  several hundred rows render without lag
- full keyboard operation (arrow keys, Enter, Escape) and combobox ARIA roles
- the current selection always present, including a saved ID missing from the catalog
- each row showing display name, ID and available metadata, with a star toggle

The settings picker keeps manual-ID entry, Refresh and the catalog source/error status
line around the combobox. The composer picker keeps its optimistic selection behavior.

### Shortlist

When the catalog exceeds `MODEL_PICKER_SHORTLIST_THRESHOLD`, the composer's empty-query
view shows the current model, then starred models, then up to
`MODEL_PICKER_RECENTS_LIMIT` recently used models. Any query searches the full catalog.
The settings picker always lists the full catalog and sorts starred models first.

The daemon records a recent when a model is set on a session under that profile, and
exposes star changes through an RPC. Shortlist state is delivered with the model list
and re-sent when it changes. A starred or recent ID no longer in the catalog remains
selectable and is marked as a saved ID.

## Remaining work

All of the above. Suggested order: catalog delivery, row metadata, shared combobox,
shortlist. The combobox and shortlist both edit `ComposerToolbar.tsx` and
`ModelPicker.tsx`, so they run in sequence.
