# Codex `/rename` command

Status: Implemented

## Behavior

The Codex composer offers `/rename [name]` alongside `/compact`. Rename applies
to the current attached, idle thread. An explicit name may contain spaces;
surrounding whitespace is trimmed. With no name, the current Codex model chooses
a concise name from the conversation context.

While typing a command token, supported prefixes such as `/`, `/re`, and `/comp`
do not show an error. Unsupported-command feedback begins when whitespace ends
an incomplete token or the text no longer matches any supported command.
Incomplete prefixes still cannot submit a model prompt.

The composer uses the native command acknowledgement flow: successful rename
clears the command text and preserves attachments; failure restores the exact
draft and reports the error. Explicit naming does not start a model turn.
Generated naming uses a model turn in a temporary thread. Neither form appends
a chat item in the original conversation or resumes a detached session.

## Ownership and persistence

The additive `sessions.command` variant carries `command: 'rename'` and optional `name`.
The daemon validates the arguments and attached idle Codex target. The runner
owns the app-server request `thread/name/set` with its authoritative thread ID.
The provider owns persisted names; SessionPlane does not edit Codex history files.

Codex session projections prefer `thread.name` over the first preview line.
The native `thread/name/updated` notification carries `threadName`, and title
updates publish that name directly through existing session notifications so
chat tabs and the sidebar share the same title. Cached projections update without
an intervening catalog read that could return a stale name. Names read from provider history survive reconnect and restart.

See the [app-server documentation](https://learn.chatgpt.com/docs/app-server)
for the native operation and history fields. Older servers that reject rename
surface the failure through the existing command error path.

## Generated-name lifecycle

For an omitted or blank name, the runner reserves the source session while a
temporary, ephemeral fork provides the conversation context to the current model.
A structured naming response is validated before applying `thread/name/set` to
the source thread. The temporary turn is separate from source history and does
not appear in saved-session listings.

The helper uses naming-only instructions and read-only permissions. Failures,
interruption, disconnection, or the generation deadline cancel the operation and
release the helper. Generation and metadata acknowledgement share a 90-second
deadline; only the generated-name host request uses a 120-second RPC timeout.
A failed generation preserves the existing title and restores
the command draft. Once a metadata request has been dispatched, a lost
acknowledgement does not prove that the provider rejected the title. Explicit
names continue to use only the metadata operation.

## Verification

Coverage checks command discovery and parsing, exact thread/name routing without
`turn/start` for explicit names, prefix validation, generated-name success and
cancellation, invalid output and unavailable targets, draft/attachment recovery,
title notifications and provider-history names. Existing compact and Claude
command behavior remains covered. Automated provider fixtures do not establish
live Extension Host acceptance.
