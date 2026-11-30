# Session sidebar

The sidebar is a React webview hosted by `SidebarViewProvider`. It shares
platform-neutral grouping and presentation helpers with the extension through
`@sessionplane/session-view`.

## Layout and interaction

- Project grouping with Pinned and Archived sections; session time buckets support
  browsing without duplicating sessions in a separate Today group.
- A collapsible search field and scope chips; scope persists in workspace state.
- Native VS Code context menus through `webview/context` and `data-vscode-context`.
- Nested task rows with source-backed status and supported navigation/control.
- Central `--va-*` tokens mapped to VS Code themes. Mock geometry supplies structure;
  mock hex values are references, not a separate hard-coded palette.

The companion [visual specification](sidebar-visual-spec.md) defines anatomy,
status marks, spacing and theme treatment. Mock 4a supplies the session layout;
its nested-task region is empty, so task-row anatomy comes from mock 3a.

## Ownership

`packages/extension/src/sidebar-view.ts` owns VS Code integration, state persistence,
commands and messages. `packages/webview/src/sidebar/` owns rendering and interaction.
`packages/session-view/src/session-view.ts` owns reusable grouping, time buckets,
status descriptions and task summaries; it imports neither VS Code nor Node APIs.

The host sends typed snapshots/events through the shared sidebar message contract.
Webview-local interaction state must not become a second daemon session catalog.
Session commands retain their existing command IDs so menus and host integration
share the same routing.

## Build and lifetime

Chat and sidebar use separate Vite entries with shared chunks. The extension build
mirrors the complete webview directory, including styles and hashed imports.
Packaging must include both entries and every referenced chunk. Retained webview
context preserves interaction state while hidden; reconnect refreshes daemon facts.

## Acceptance

Grouping, filtering, task rows and accessible state descriptions are tested at their
own boundaries. Theme contrast, focus, context menus and live session updates need
host/browser verification. TASK-1 and TASK-8 track remaining live-subagent acceptance.
