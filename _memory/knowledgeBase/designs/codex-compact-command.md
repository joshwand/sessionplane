# Codex `/compact` command

Status: Proposed

## Goal

Let a user explicitly compact an attached Codex conversation from the vsagent
composer. The action must use Codex's native app-server compaction operation so
the resulting thread history and context accounting remain authoritative.

## Current behavior

The composer treats every slash-prefixed Codex submission as unsupported, does
not offer command completion for Codex sessions, and directs the user to the
Codex CLI. The daemon's command catalog is Claude-oriented even though it lists
`compact` among its built-ins.

Codex app-server 0.153.3 exposes `thread/compact/start` with a `threadId`. It
reports the resulting history boundary as a `contextCompaction` thread item and
publishes token-usage updates. It also wraps compaction in the existing
`turn/started` and `turn/completed` lifecycle, so no separate compaction state
machine is needed.

## User experience

- In an attached Codex session, typing `/` offers `/compact` with a short
  description. Other Codex slash commands remain unavailable unless separately
  implemented.
- Submitting exactly `/compact`, allowing surrounding whitespace, starts native
  compaction for the current thread. Arguments are not accepted because the
  app-server operation has no argument field.
- The command can be submitted only while the session is idle.
- Accepted compaction clears the composer. Existing Codex turn events provide
  busy/idle state, and the feed renders the resulting compaction boundary and
  token-usage update.
- A rejected or failed request returns the exact `/compact` draft to the
  composer and shows an error. It must not silently become a prompt sent to the
  model.
- `/compact anything` and every other slash-prefixed Codex submission remain
  blocked with provider-specific guidance.

## Contract and ownership

Command recognition belongs at the session-command boundary, before ordinary
message dispatch. The client sends a typed command request tied to the exact
session; it does not encode `/compact` as user input. The daemon validates that
the session is an attached, idle Codex thread, then asks the runner to invoke
`thread/compact/start` for its authoritative thread ID.

The runner owns the Codex transport and thread identity. Its existing
`turn/started`, `turn/completed`, error, and token-usage handlers own the
operation's lifecycle. Existing feed processing remains the source of
persisted thread items; the command path does not fabricate one.

## Compatibility

The Codex command list contains only actions vsagent implements. If an older
app-server rejects the native request, vsagent reports that failure and restores
the draft. Claude `/compact` behavior is unchanged.

## Verification

Automated coverage must establish:

- Codex autocomplete offers `/compact` and no unsupported built-ins.
- Exact command parsing cannot route `/compact` or its failure fallback through
  ordinary message send or `turn/start`.
- An idle attached Codex runner calls `thread/compact/start` with the exact
  thread ID; busy and non-Codex sessions do not call it.
- Existing Codex turn events restore runner state, and the feed renders the
  authoritative compaction boundary.
- A failed command restores the composer draft and reports the error.

Live acceptance on a disposable Codex thread confirms that the command completes
and produces a visible compaction boundary.

## Documentation impact

When shipped, update this status and the Codex parity capability table. Update
the system architecture only if implementation changes the runner interface,
session command routing, or provider capability advertisement described there.
