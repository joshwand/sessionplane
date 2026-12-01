# Session read/unread state

Status: approved and implemented (TASK-10). Visual and interactive acceptance in a real
VS Code window is outstanding.

Read state tells the user which sessions have produced something they have not
yet looked at. It is SessionPlane-owned state, independent of session status, pin,
archive and search/filter state.

## Decisions

- **Owner:** the daemon. State persists under the SessionPlane home so every VS Code
  window and future web/mobile clients see the same answer. The extension never
  stores read state of its own.
- **What makes a session unread:** only attention-worthy activity, meaning a turn
  ending (the session is no longer running and its transcript activity is newer
  than the read watermark) or the session entering needs-input after the watermark.
  Streaming progress on a running session does not flip it to unread.
- **What marks it read:** a chat panel for the session that is visible in an
  active window (on reveal, and again as new items arrive while it stays visible),
  or an explicit Mark read / Mark all read action.
- **Mark unread:** an explicit action that keeps the session unread until the next
  read event, regardless of activity timestamps.
- **First run:** the store records a seed time when first created. A session with
  no record uses the seed time as its watermark, so existing history starts read.
- **Separation:** archiving, unarchiving, pinning, search and filters neither read
  nor write read state. Archived sessions keep their read state; display surfaces
  decide whether to count them.

## Model

Per-session record: `readAt` (ISO watermark) and an optional `markedUnread` flag.
Store-level `seededAt`.

```text
watermark = record.readAt ?? seededAt
unread = record.markedUnread
      || (status != running && lastActivityAt > watermark)
      || (status == needs-input && needsInputSince > watermark)
```

`needsInputSince` is the daemon's observation time of the transition into
needs-input; when unknown, `lastActivityAt` stands in. A session whose transcript
advanced while the daemon was down is therefore unread once it is no longer running,
which matches "a turn ended since you last looked".

Marking read sets `readAt` to the current time (never earlier than the session's
`lastActivityAt`) and clears `markedUnread`. Records for sessions that no longer
exist in the listing are pruned.

## Contracts (additive)

- `Session.unread?: boolean`, computed by the daemon on every published session.
  Absent means an older daemon; clients render nothing rather than guessing.
- `sessions.markRead { sessionIds: string[]; read: boolean }` updates the store
  atomically and republishes `session.updated` for each changed session.
- Persistence: a versioned JSON file in the SessionPlane home written atomically.

## Presentation

- Sidebar row: a small unread dot (`--va-unread-dot`) before the title and a heavier
  title weight, distinct from status marks and colors. "Unread" is part of the row's
  accessible name.
- Each action is offered both inline (hover controls, like pin and archive) and in
  the native VS Code menus: Mark read / Mark unread on the row; Mark all read on the
  project group header and in the sidebar toolbar/overflow menu.
- Project group header shows an unread count of non-archived sessions.
- When `Session.unread` is absent (older daemon) no dot, count or read action appears.

## Owners

- `protocol`: `Session.unread`, `sessions.markRead`.
- `daemon`: `read-state.ts` (`ReadStateStore`, `read-state.json` in the SessionPlane home).
- `daemon`: unread stamped in `DaemonServer.decorate()`; pruning on a full
  `sessions.list` skips providers whose listing was incomplete in that call
  (`SessionService.listSessions(projectPath, reportIncomplete)`), so a failed Codex
  listing never erases Codex records.
- `extension`: `ChatPanels` marks a session read (500 ms per-panel debounce) only while
  its panel is visible, the window is focused and the latest session is unread;
  sidebar `setRead` messages and native menu commands go through `markSessionsRead`.
  Native commands: `sessionplane.markSessionRead`/`markSessionUnread` (row, via the
  `sessionplaneReadState` context key), `sessionplane.markProjectSessionsRead` (group header),
  `sessionplane.markAllSessionsRead` (overflow, gated by `sessionplane.hasUnread`). The overflow
  command covers every session the host holds, including archived and filtered-out
  ones; the inline toolbar button covers visible rows only.
- `session-view`: the `setRead` sidebar message. `webview/src/sidebar/`: unread
  selection and rollup helpers in `model.ts`, row and header rendering in `Sidebar.tsx`.
