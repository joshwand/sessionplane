# Session read/unread state

Status: approved product decisions (TASK-10); implementation in progress.

Read state tells the user which sessions have produced something they have not
yet looked at. It is vsagent-owned state, independent of session status, pin,
archive and search/filter state.

## Decisions

- **Owner:** the daemon. State persists under the vsagent home so every VS Code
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
- Persistence: a versioned JSON file in the vsagent home written atomically.

## Presentation

- Sidebar row: a small unread dot in the content column and a stronger title
  weight, distinct from status marks and colors (see sidebar visual spec).
- Row context menu: Mark read / Mark unread. Overflow and project group menus:
  Mark all read for the scope.
- Project group header rollup includes an unread count of non-archived sessions.

## Owners

- `protocol`: `Session.unread`, `sessions.markRead`.
- `daemon`: read-state store, unread computation in session publication.
- `extension`: chat panel visibility to `markRead`, sidebar message routing.
- `session-view` and `webview/src/sidebar/`: rollup counts, row and menu rendering.
