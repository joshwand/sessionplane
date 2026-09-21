# Codex `/rename` command

Status: Implemented

## Behavior

The Codex composer offers `/rename <name>` alongside `/compact`. Rename applies
to the current attached, idle thread. The name may contain spaces; surrounding
whitespace is trimmed. A missing or blank name produces usage guidance without
submitting a prompt. Unsupported slash commands remain blocked.

The composer uses the native command acknowledgement flow: successful rename
clears the command text and preserves attachments; failure restores the exact
draft and reports the error. Rename does not start a model turn, append a chat
item, or automatically resume a detached session.

## Ownership and persistence

The additive `sessions.command` variant carries `command: 'rename'` and `name`.
The daemon validates the arguments and attached idle Codex target. The runner
owns the app-server request `thread/name/set` with its authoritative thread ID.
The provider owns persisted names; vsagent does not edit Codex history files.

Codex session projections prefer `thread.name` over the first preview line.
The native `thread/name/updated` notification carries `threadName`, and title
updates publish that name directly through existing session notifications so
chat tabs and the sidebar share the same title. Cached projections update without
an intervening catalog read that could return a stale name. Names read from provider history survive reconnect and restart.

See the [app-server documentation](https://learn.chatgpt.com/docs/app-server)
for the native operation and history fields. Older servers that reject rename
surface the failure through the existing command error path.

## Verification

Coverage checks command discovery and parsing, exact thread/name routing without
`turn/start`, invalid names and unavailable targets, draft/attachment recovery,
title notifications and provider-history names. Existing compact and Claude
command behavior remains covered. Automated provider fixtures do not establish
live Extension Host acceptance.
