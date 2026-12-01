# Model picker for large catalogs

Status: implemented. Catalog delivery, row metadata, the shared combobox and the
starred/recent shortlist are implemented. Execution is tracked
under TASK-143 and its subtasks.

## Problem

A provider profile's catalog can hold hundreds of models once discovery is on (the
OpenRouter endpoint returns several hundred). Both model pickers were native `<select>`
elements, which cannot be navigated at that size: settings filtered a separate select
through a search input, and the composer had a bare select with no search. The
composer also received only the profile's configured catalog, never discovered models
(see [model catalog discovery](model-catalog-discovery.md)).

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
   and stay out of `sessionplane.providerProfiles`.
6. Unprofiled sessions use the same combobox. The shortlist view applies only when the
   catalog has more than `MODEL_PICKER_SHORTLIST_THRESHOLD` entries; below it the
   picker lists every model, as the native lists do today.

## Behavior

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

Settings merges the live and saved catalogs with `mergeLiveAndSaved`
(`settings/Settings.tsx`): live order first, saved-only IDs appended. For an ID in
both, the saved entry's `id`, `canonical` and `displayName` win (a saved canonical
edit survives Refresh) and `contextLength` and `pricing` come from the live entry,
falling back to the saved one.

### Shared combobox

Implemented (TASK-143.3) as `ModelCombobox` (`packages/webview/src/ModelCombobox.tsx`),
with pure filtering, row building and formatting in `src/model-combobox/filter.ts` and
styles in `src/model-combobox/model-combobox.css`, which `style.css` and `settings.css`
`@import` so the rules land in each entry's own stylesheet (a component-level CSS import
would emit a shared chunk stylesheet that no webview host links). Both hosts use it.

- Host-neutral items: `id`, optional `displayName`, `description` (shown as the row
  title), `contextLength` and `pricing` (`ModelPricing` from protocol). Duplicate IDs
  collapse, first wins.
- The trigger is a button with a chevron showing the current display name, titled with
  the host's `title` or else the model ID when it differs. It keeps the host's `id`
  (so a host `<label htmlFor>` names it), carries `aria-haspopup="listbox"` and an
  `aria-expanded` that follows the popup, and stays rendered while open; clicking it
  toggles the popup.
- `variant` chooses the trigger look: `toolbar` matches the composer's native select
  pills, `field` (default) is a full-width form dropdown.
- The popup holds a search input at the top (`<id>-search`, named "Search models",
  `role="combobox"` with `aria-expanded`, `aria-controls` and `aria-activedescendant`,
  focused on open) over a `role="listbox"` (named `<label> options`) of `role="option"`
  rows with `aria-selected`, `aria-setsize` and `aria-posinset`.
- Filtering is a case-insensitive substring match over ID and display name. An empty
  query lists every entry in catalog order. After a query change the active row is the
  first match other than the retained current row or the empty option.
- Rows are virtualized with `@tanstack/react-virtual`; a range extractor keeps the
  active row rendered so `aria-activedescendant` never dangles. Rows are 24px for a
  name alone and 38px with an ID line (`rowHeight()`, `ROW_HEIGHT_SINGLE`,
  `ROW_HEIGHT_DOUBLE`); the same value sets the virtualizer estimate and the inline
  row height. Row keys follow content and sizes are re-measured when the rows change.
- Arrow keys, Home, End, Enter and Escape operate it; non-selectable rows are skipped.
  Keys are ignored during IME composition. Escape closes without selecting, stops the
  native event and returns focus to the trigger; Shift+Tab also closes it. Mousedown
  inside the popup does not blur the input, so scrollbar drags keep it open.
- The current value is always present: a value missing from the items gets a synthetic
  first row marked with `missingLabel`, and the current row survives any query.
- An optional `emptyOption` row selects `''`; it can be non-selectable (a placeholder).
- Rows show the display name in the UI font with context length (`200K`, `1M`) and
  input/output price per million tokens (`free` for 0) muted on the right, and the ID
  on a smaller muted monospace second line when it differs from the name. A checkmark
  in a gutter reserved on every row marks the current value; hover uses the list hover
  color and the keyboard-active row the quick-input focus color, with
  `contrastActiveBorder` as an outline in high-contrast themes.
- The popup uses the quick-input background, widget border and widget shadow, with a
  minimum width of 360px (or the trigger width) capped at the viewport.
- `placement` forces the popup above or below; otherwise it opens upward when there is
  not enough room below. On open it shifts left to stay inside the viewport.
- Becoming disabled while open closes it.

Settings (`settings/ModelPicker.tsx`) maps catalog entries to items, uses
`missingLabel` "saved/manual ID", maps `allowEmpty`/`emptyLabel` to the empty option,
and wires the source/error status line through `ariaDescribedBy`. It keeps the
manual-ID field, the "Use model ID" button and Refresh. `onChange(id, entry)` passes the
catalog entry for a chosen ID and none for a manual or empty choice.

The composer (`ComposerToolbar.tsx`) maps `ModelChoice` to items, uses the `toolbar`
variant and opens the popup upward (`placement="above"`). It keeps optimistic selection, and it still prepends the
current model as a plain item when the catalog omits it, so no missing-ID label shows
in the composer. `.toolbar-pickers` no longer clips (the popup would be cut off); the
picker minimum widths drop in the existing 520px and 420px composer container queries
instead.

`test/model-combobox.visual.html`
renders both variants, open and closed, in dark and light themes (`?theme=light`,
`?open=toolbar|field|reported|shortlist`) for browser screenshots. The look inside a real VS
Code webview, narrow-viewport clamping and high-contrast themes are not yet checked.

### Shortlist

Implemented (TASK-143.4) in the daemon, extension, composer and settings.

Daemon (`daemon/src/model-shortlist-store.ts`, `server.ts`):

- A shortlist is `{ starred, recents }` per key: `{ profileId }` for a profiled session,
  `{ provider }` otherwise. It is stored in `model-shortlist.json` in the SessionPlane
  directory (`version: 1`, keys encoded `profile:<id>` / `provider:<p>`), loaded
  tolerantly and saved atomically through a chained write.
- A recent is recorded, most recent first, deduped and capped at
  `MODEL_PICKER_RECENTS_LIMIT` (5), when a model is set on a session: `sessions.setModel`
  and resume onto an attached runner (`setRunnerModel`), resume that attaches a runner
  with a model, and `sessions.create` with an explicit model. Blank IDs are ignored and
  IDs are trimmed. Quota fallback and profile switches do not record. The key comes from
  the runner context or the resume/create profile.
- `models.shortlist.get { key }` returns the shortlist; `models.shortlist.star
  { key, modelId, starred }` toggles idempotently, capped at `MODEL_SHORTLIST_STAR_LIMIT`
  (200). Every change is broadcast as `models.shortlistChanged { key, shortlist }` to all
  connections. The capability `modelShortlist: { rpcVersion: 1 }` is advertised, so
  `DaemonStatus.capabilities` is always present.
- Entries for deleted profiles are not pruned.

Delivery: the design originally had the shortlist ride on the model list. Profiled
catalogs come from the extension (`models.discover`), so the extension fetches the
shortlist separately and relays it:

- Composer (`chat-panel.ts`): after each `models` post it posts
  `{ type: 'modelShortlist', key, shortlist }` for the panel's key, and again on
  `models.shortlistChanged` for that key. The key is the resolved profile, else the
  session's recorded `activeProfileId`, else the provider, so profile stars never mix
  into the provider list. Staleness uses the same generation and open-panel guards as
  the catalog. Webview `toggleModelStar { modelId, starred }` maps to
  `models.shortlist.star`. Nothing is posted when the daemon lacks the capability,
  which the panels cache per connection.
- Settings (`settings-service.ts`, `settings-panel.ts`): `settingsModels` carries
  `shortlist` for the request's key; `toggleModelStar` is handled outside the settings
  mutation queue and answered with `settingsModelShortlist`, which also forwards every
  daemon change. A shortlist failure never fails the catalog reply.

Webview:

- `ModelCombobox` takes `starred` and `onToggleStar`: a star at each model row's right
  edge (filled and always visible when starred), toggled by click without selecting or
  closing, or by Alt+S on the active row (matched by key code, ignored with Ctrl, Meta
  or Shift so AltGr input still types). Starred state is exposed as the option's
  description.
- `shortlistIds` switches the empty-query view to those IDs, current first, followed by
  a non-selectable "Type to search all N models" footer; a row unstarred while open
  stays until the popup closes. Any query searches the full catalog. An ID not in the
  catalog is listed, selectable and marked with `savedLabel` ("saved ID").
- Composer: `App.tsx` keeps the last `modelShortlist` and applies it only when its key
  matches the current profile (or a provider key with no profile), so the order of the
  `profiles` and `modelShortlist` messages does not matter; star toggles update it
  optimistically. Above `MODEL_PICKER_SHORTLIST_THRESHOLD` (25) models it passes
  `shortlistIds` = current, starred, recents; at or below, the full list.
- Settings: `useSettingsModels` keeps the shortlist keyed by scope plus provider or
  profile ID (not the settings baseline, so stars persist across saves) and exposes
  `starred` and `onToggleStar` only once a shortlist has arrived. Toggles are optimistic;
  catalog replies cannot overwrite the shortlist while a toggle is outstanding (cleared by
  the reply or a 5-second settle timeout), and the host answers a failed toggle with the
  daemon's current shortlist so the star reverts. `ModelPicker` always lists the full
  catalog with starred models first in starred order; a starred ID missing from the
  catalog is listed with the item's `saved` flag ("saved ID") and selected without a
  catalog entry, while a missing selected value keeps "saved/manual ID". Disabled pickers
  show no stars. Starring never changes the settings draft. Primary and subagent pickers
  share the profile's shortlist; the two session-default pickers use their provider's.

## Remaining work

None for TASK-143. Possible follow-ups: pruning shortlist entries for deleted profiles,
caching the shortlist capability in the settings service, and a rollback signal for a
settings star toggle when the daemon is unreachable.
