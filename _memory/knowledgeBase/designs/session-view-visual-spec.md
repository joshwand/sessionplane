# Session view and composer visual specification

Compatible Claude/Codex edits use shared `EditCards`/`DiffCard` presentation, and
Codex child conversations render inline. The background dock and composer summary
share an opt-in work projection. When that task projection is unavailable, the
composer agent chip expands current-session agent details and offers provider
conversation inspection using the existing session task feed. Terminal log
handoff and periodic sampling remain unimplemented;
[detached work](m3-detached-work.md) defines their boundaries.

Mock 5b supplies session-view anatomy, 2c the composer, 3b expanded subagents, and
5c the detached dock. Structure, spacing and type scale follow the mock; colors
use centralized `--va-*` tokens mapped to VS Code themes. Literal mock colors are
reference values, not a requirement to override the active theme.

The mock's own hex values are recorded beside each token below so that swap stays cheap.

## Token layer

Defined once at the top of `style.css`. Nothing outside the token block references a
`--vscode-*` variable or a literal colour.

### Surfaces

| Token | Mock | Theme mapping |
| --- | --- | --- |
| `--va-surface-base` | `#1f1f1f` | `--vscode-editor-background` |
| `--va-surface-chrome` | `#181818` | `--vscode-sideBar-background`, falling back to editor background |
| `--va-surface-raised` | `#2a2a2a` | `--vscode-editorWidget-background` |
| `--va-surface-sunken` | `#1c1c1c` | `--vscode-textCodeBlock-background` |
| `--va-surface-inset` | `#232323` | `--vscode-input-background` |

### Borders

| Token | Mock | Theme mapping |
| --- | --- | --- |
| `--va-border` | `#2b2b2b` | `--vscode-panel-border` |
| `--va-border-strong` | `#3a3a3a` | `--vscode-widget-border`, falling back to panel border |

### Text tiers

The mock steps down through `#e8e8e8` → `#cccccc` → `#9d9d9d` → `#8f8f8f` → `#6f6f6f`.
That is one hue at descending contrast, so derive the faint tiers with `color-mix` on the
theme's muted foreground rather than inventing greys that fight the theme.

| Token | Mock | Theme mapping |
| --- | --- | --- |
| `--va-text-strong` | `#e8e8e8` / `#dedede` | `--vscode-foreground` |
| `--va-text` | `#cccccc` / `#d4d4d4` | `--vscode-editor-foreground`, falling back to foreground |
| `--va-text-muted` | `#9d9d9d` / `#8f8f8f` | `--vscode-descriptionForeground` |
| `--va-text-faint` | `#6f6f6f` (dark only) | Theme-specific mix in `tokens.css`; `--va-text-muted` for high-contrast/unknown themes |

Text colors must meet the 4.5:1 contrast floor on their intended surfaces.
`--va-text-faint` uses theme-specific treatment in `tokens.css`, with the full muted
tier as the high-contrast/unknown-theme fallback. Literal mock colors are not a
contrast exception. Verify computed foreground/background combinations in a browser
for each supported theme family.

### Accents

The two tinted lanes are the load-carrying idea in the mock and the thing most missing
today. Both are a wash of one hue over the base surface, not a flat colour, so build them
with `color-mix` against `--va-surface-base` — that survives a light theme, where a
hard-coded `#212a31` would not.

Delegated / subagent lane (blue-grey):

| Token | Mock | Theme mapping |
| --- | --- | --- |
| `--va-delegated-bg` | `#212a31` | `color-mix(in srgb, var(--vscode-charts-blue) 8%, var(--va-surface-base))` |
| `--va-delegated-bg-footer` | `#1e262c` | `color-mix(in srgb, var(--vscode-charts-blue) 5%, var(--va-surface-base))` |
| `--va-delegated-border` | `#33414d` | `color-mix(in srgb, var(--vscode-charts-blue) 22%, var(--va-surface-base))` |
| `--va-delegated-border-inner` | `#2f3a44` | `color-mix(in srgb, var(--vscode-charts-blue) 15%, var(--va-surface-base))` |
| `--va-delegated-label` | `#8fb4d8` | `color-mix(in srgb, var(--vscode-charts-blue) 55%, var(--va-text-strong))` |
| `--va-delegated-action` | `#7f9ab5` | `--vscode-textLink-foreground` |
| `--va-running` | `#6f9fd8` | `--vscode-charts-blue` |

Blocking / attention lane (amber):

| Token | Mock | Theme mapping |
| --- | --- | --- |
| `--va-blocking-bg` | `#282318` | `color-mix(in srgb, var(--vscode-charts-yellow) 9%, var(--va-surface-base))` |
| `--va-blocking-border` | `#8a7440` | `color-mix(in srgb, var(--vscode-charts-yellow) 45%, var(--va-surface-base))` |
| `--va-blocking-label` | `#c9a95e` | `--vscode-charts-yellow` |
| `--va-blocking-text` | `#e0cf9e` | `color-mix(in srgb, var(--vscode-charts-yellow) 35%, var(--va-text-strong))` |

Diff and status:

| Token | Mock | Theme mapping |
| --- | --- | --- |
| `--va-add` | `#8fae8c` | `--vscode-gitDecoration-addedResourceForeground` |
| `--va-del` | `#c07272` | `--vscode-gitDecoration-deletedResourceForeground` |
| `--va-add-line-bg` | `#1e2a20` | `--vscode-diffEditor-insertedTextBackground` |
| `--va-del-line-bg` | `#2e1f1f` | `--vscode-diffEditor-removedTextBackground` |
| `--va-done` | `#8fae8c` | `--vscode-charts-green` |

Actions:

| Token | Mock | Theme mapping |
| --- | --- | --- |
| `--va-primary-bg` | `#0078d4` | `--vscode-button-background` |
| `--va-primary-fg` | `#fff` | `--vscode-button-foreground` |
| `--va-secondary-bg` | `#3a3a3a` | `--vscode-button-secondaryBackground` |
| `--va-secondary-fg` | `#cccccc` | `--vscode-button-secondaryForeground` |
| `--va-danger-bg` | `#6f3535` | `color-mix(in srgb, var(--vscode-charts-red) 45%, var(--va-surface-raised))` |
| `--va-danger-fg` | `#e8d6d6` | `--vscode-foreground` |
| `--va-link` | `#4daafc` | `--vscode-textLink-foreground` |

User message bubble:

| Token | Mock | Theme mapping |
| --- | --- | --- |
| `--va-bubble-bg` | `#2a3946` | `color-mix(in srgb, var(--vscode-charts-blue) 14%, var(--va-surface-raised))` |
| `--va-bubble-border` | `#35485a` | `color-mix(in srgb, var(--vscode-charts-blue) 26%, var(--va-surface-raised))` |
| `--va-bubble-fg` | `#e2ebf3` | `--vscode-foreground` |

## Type scale

Two families only: `system-ui` for UI and prose, `ui-monospace, Menlo, monospace` for
every path, metric, count, duration and code fragment. The mock is rigorous about this —
if a number is displayed, it is monospace. Map them to `--vscode-font-family` and
`--vscode-editor-font-family` respectively.

Sizes are absolute px, taken from the mock rather than scaled off `--vscode-font-size`.
This is a deliberate fidelity call: the mock's scale is tight (a half-pixel separates
body from row text) and reflowing it off a user-configured base would collapse the
distinctions. Record it as a design default needing sign-off.

| Token | Size / weight / leading | Used for |
| --- | --- | --- |
| `--va-font-title` | `600 14px/1.2` | session title in the header |
| `--va-font-body` | `13.5px/1.65` | assistant prose, user bubble text (`1.6`), composer input |
| `--va-font-row` | `12.5px/1.3` | card titles, delegated child rows, queue entries |
| `--va-font-control` | `500 12px/1` | pill buttons, footer controls |
| `--va-font-mono-meta` | `11.5px/1` | metrics, paths, durations, counts |
| `--va-font-mono-small` | `11px/1` | secondary metrics on child rows |
| `--va-font-eyebrow` | `600 9.5px/1`, `letter-spacing .08em`, uppercase | `DELEGATED`, `BLOCKING`, `SUB`, phase headers (`10px`, `.09em`) |

The eyebrow is the mock's primary structural device and has no equivalent in the current
CSS. It is how a card announces what kind of thing it is without a heavy header.

## Geometry

- Radii: the mock's dominant radius is `4px` (chips, buttons, small cards — roughly 55
  occurrences vs. 28 for `6px`), not `6px` as an earlier pass of this spec claimed. `6px`
  is reserved for lanes and larger containers. Full picture: `4px` chips, buttons and
  small cards (e.g. `.result-card`), `5px` pill controls, `6px` cards and lanes, `8px`
  composer shell, `10px 10px 3px 10px` user bubble (the clipped corner points at the
  sender). Where the mock and this spec's earlier text disagreed, the implementation
  follows the mock (e.g. `.result-card` stays `4px`).
- Card header rows: `8px 11px` padding, `9px` gap, bottom border in the lane's inner
  border colour. Card bodies: `7px 11px 9px`.
- Transcript: `18px 22px` padding, flex column, `15px` gap between turn items. Items are
  `flex: none` — the mock never lets a block stretch.
- Prose and cards cap at `76ch`. The user bubble caps at `62%` of the width and is
  right-aligned via `justify-content: flex-end` on a full-width row.
- Header and dock: `10px 16px` and `9px 16px 12px`, both on `--va-surface-chrome` with a
  `1px` divider.
- Composer shell: `10px 12px 8px`, `10px` internal gap, focus state moves the border to
  `--va-primary-bg` (mock 2c shows `#0078d4` on the focused shell).

## Motion

One animation, used everywhere something is live:

```css
@keyframes va-pulse { 0%, 100% { opacity: 1 } 50% { opacity: .35 } }
```

Applied as `animation: va-pulse 1.6s ease-in-out infinite` to status dots — `8px` in the
header, `6px` on a subagent header and the live status line, `5px` on delegated child
rows. Must be disabled under `prefers-reduced-motion: reduce`; the mock does not say so,
but shipping an infinite pulse without that guard is wrong.

## Status marks

Status marks follow the sidebar's light model (`sidebar-visual-spec.md`): a mark that is
lit, moving, or saturated means something is live, and a settled state recedes. A solid
saturated green circle is never drawn, because it reads as either "active" or
"new/unread" and both are wrong for finished work. Green, at full strength, is reserved
for `--va-add` (added lines).

| State | Mark | Colour |
| --- | --- | --- |
| Tool call or subagent pending | the sidebar's turning circular-arrows mark (`va-spin`) | `--va-running` (blue) |
| Tool call or subagent succeeded | `✓` | muted green, a `color-mix` of `--va-accent-green` toward `--va-text-muted` |
| Tool call or subagent failed | `✕` | `--va-accent-red` |
| Header dot, running | turning circular-arrows mark, as the sidebar session row | `--va-running` |
| Header dot, idle | solid dot, the sidebar's idle treatment | `--va-dot-idle` (muted grey) |
| Test card passed counts and badge, completed plan entry | text and glyph | the same muted green as a succeeded tool call |

The subagent lane header uses the same marks as a tool call, so a finished lane shows
the muted `✓` rather than a green dot. While it runs, the turning mark is the lane's one
live marker; it is not paired with a second pulsing dot. Under
`prefers-reduced-motion: reduce` the turning mark stops and keeps its shape, as in the
sidebar.

## Component anatomy

### Header (mock 5b)

Pulsing status dot · title · branch chip (monospace, with the small fork glyph, on a
tinted chip background) · then right-aligned monospace metrics: `96k ctx`, `$1.18`, and a
`Changes 12` button on `--va-surface-raised`.

Only the context figure exists today. Spend needs `Session.costUsd` (unwired, D10/D17)
and `Changes N` needs a changed-file count. Omit both rather than inventing them; leave
the slot so they drop in.

### Turn items (mock 5b)

- User message: right-aligned bubble, asymmetric radius, blue-tinted.
- Assistant text: bare prose at `76ch`. No bubble, no border, no avatar.
- Live status line at the tail: pulsing dot · monospace operation text · elapsed.

### Delegated fold (mock 5b, D7)

A blue-tinted lane. Header: chevron · `DELEGATED` eyebrow · `2 subagents · this turn` ·
right-aligned `blocks the reply` in muted monospace. Body: one row per subagent — pulsing
dot · name (ellipsised) · monospace progress (`phase 3 of 3 · 217 steps`) · `open` link.

### Subagent expanded (mock 3b, D9)

Same lane, opened. Header gains a `SUB` badge chip and `running 4m 06s`. Below it a stat
strip — `217 steps`, `38k tok`, `23 files read`, `4 edited`, with `Open as session ↗`
pushed right; values in `--va-text-strong`, labels muted. Then its own `max-height: 300px`
scroll of phase groups: each phase is an uppercase label · a `1px` hairline rule filling
the space · monospace `88 steps · 1m 10s`. Steps are two columns — a `32px` monospace verb
(`grep`, `read`, `edit`, `bash`, `note`) and an ellipsised argument; failures recolour
both to the del tone; collapsed runs read `… 84 more reads collapsed  show`. Footer:
`Parent resumes when this returns.` · `Follow output` · `Cancel` (danger-tinted).

### Inline result card (mock 5b, D12)

Header on `--va-surface-raised`: monospace path · `+24` in add · `−2` in del · right-aligned
`Open diff` (secondary) and `Keep` (a muted blue fill, distinct from the primary blue).
Body is sunken with monospace hunk lines at `12.5px/1.65`, `@@` header in faint, added and
removed lines carrying both a foreground and a background tint.

### Blocking bar (mock 5b, D8)

Sits in the dock directly above the composer, not in the transcript. Amber-bordered row:
`BLOCKING` eyebrow · sentence naming the subagent and the command inline as code ·
`Deny` (secondary) · `Allow once` (amber fill, near-black text). This is the anchor the
existing permission cards should be restyled into.

### Composer (mock 2c, D15–D17)

Top to bottom:

1. Queue header — `QUEUED · SENDS IN ORDER WHEN THE RUN YIELDS` eyebrow · count · `Clear`.
2. Queue stack — numbered inset rows, each with an `✕`; entries may carry attachment cards.
3. Composer shell — focused border in primary; the text area renders `@`-mention and
   branch tokens as tinted monospace chips inline.
4. Attachment chips — image (with a thumbnail), typed files (`JSON`, `DOC`, `SEL` badges),
   each with a name line and a monospace detail line (`1440×900 · 284 KB`, `editor selection`).
5. Pasted-blob card — `PASTED · 412 LINES` eyebrow · kind · `Expand` · `✕`, over a
   truncated monospace preview ending in `… 410 more lines`.
6. Footer row — model pill and mode pill (both `▾`), then `/`, `@` and an attach glyph as
   bare monospace buttons that fill on hover; right-aligned `+18k attached · 114k / 200k`
   in monospace and the send button, which reads `Queue ⏎` while a turn is running.

The footer's pill treatment is the visible difference from today's bare labelled
`<select>` elements. Keep the native `<select>` for keyboard and accessibility and style
it as a pill; do not rebuild it as a div.

## Deliberately not derivable from the mock

Do not invent these — they need data that does not flow yet:

- Spend (`$1.18`, `· $X`) — needs `Session.costUsd` from the result message's `modelUsage`.
- `Changes N` — needs a changed-file count.
- `+18k attached` — needs attachment token accounting (D16).
- Subagent stat strip figures and phase grouping — needs per-subagent metrics the
  transcript reducer does not currently emit (D9).
