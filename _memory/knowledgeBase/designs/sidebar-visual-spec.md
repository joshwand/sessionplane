# Sidebar visual specification

The React sidebar uses centralized `--va-*` tokens mapped to VS Code themes.
Mock 4a supplies session layout; mock 3a supplies nested-task anatomy because 4a's
task region contains no child rows. Mock colors are reference values, not a
requirement to override the active theme.

## Anatomy

The header contains the session heading and new/search/overflow actions. Search
expands inline with scope chips. Project groups show a path, count and collapsed
attention rollup. Pinned and Archived sections support retrieval without duplicating
sessions in a separate Today group. Time buckets divide session lists.

Session rows reserve columns for a twisty and status mark, followed by a flexible
content column. Titles align whether or not a row has children. The content shows:

- Title and relative activity time on the first line.
- Status, branch/worktree chip and diff summary on the metadata line.
- Current activity or a waiting explanation when applicable.

Long titles and paths truncate without increasing the gutter. Activity paths favor
the useful filename end. Selection uses the delegated accent; approval attention
uses the blocking accent. A completed session is visually quiet, not implicitly unread.

## Status marks

| State | Mark and treatment |
| --- | --- |
| Running | Circular-arrows spinner in the running accent; identifiable when motion is disabled. |
| Needs input | Amber attention mark and a concise waiting explanation. |
| Idle | Filled mark, indicating an available session. |
| Done | Hollow mark with neutral text. |
| Error | Error-colored mark and failure detail. |
| Unknown | Distinct from done; absence of evidence must not imply completion. |

Reduced motion stops animation without removing the status glyph. Color alone must
not carry the distinction. Nested task indicators follow the same rule.

## Branch and worktree presentation

A main-checkout session uses the branch glyph. A managed worktree uses a distinct
worktree glyph on the same chip. The row shows the branch name once; the worktree
basename appears separately only when different. The tooltip can carry the full
path and both identities without forcing duplicate text into the row.

## Tooltips and accessibility

Pointer tooltips and accessible names serve different reading contexts. A tooltip
may contain the session title, state/elapsed time, runner, model, authentication,
context, permission mode, branch/worktree, activity, error and project path. Omit
facts that are unavailable rather than inventing values. Keep tooltips on the body
so they do not pollute the tree item's accessible name.

Task rows expose label, state and supported actions. Focus must remain recoverable
after removal or collapse. Action buttons need independent accessible names and
must not become part of an unrelated row label. Verify accessible names in a browser;
jsdom alone does not establish Chromium behavior.

## Nested work

Subagent rows stay under their session/task identity. Detached process jobs belong
in the background dock, with separate ownership and lifetime semantics. A token
figure represents measured task usage only; missing usage is not zero. Stop and
other controls require current capability evidence, not a row's existence.

## Geometry and theme validation

The mock baseline uses an 8px column gap, roughly 8px vertical row padding, 13px
titles, 11px metadata, and an 11px status glyph. Shared tokens and CSS own exact
runtime values. Keep compact controls keyboard-accessible and text contrast legible
across dark, light and high-contrast themes. Read/unread state is separate product
state; neither a finished status nor a color choice implements it.

Source owners: `webview/src/sidebar/`, `tokens.css`, and shared session-view helpers.
