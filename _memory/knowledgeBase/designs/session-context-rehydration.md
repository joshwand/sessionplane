# Session context and composer rehydration

## Approved behavior

Session rows show a compact `Context 42k` on the metadata line. The session
header and composer show the available context reading even when the session has
no attached runner. Missing usage is explicitly unavailable, never an inferred
zero. Context occupancy describes the last known reading; it is distinct from
cumulative token usage, a price quote for resuming, and account quota.

Opening a closed session restores its available model, permission mode, context
reading and session settings without attaching a runner. Session identity changes
must not carry another session's picker values or settings into the new view.
Same-session refreshes must preserve a pending local picker selection until the
host confirms or refuses it.

## Recovery constraints

Claude history remains read-only and uses bounded transcript reads. Codex history
comes through the app-server; reading its rollout files is not an alternate
recovery path. Missing provider fields remain unknown unless SessionPlane previously
observed and retained them. Provider-reported current facts take precedence over
older retained facts.

Retained session metadata belongs under the daemon's own state directory. It must
not retain credentials, prompt content, live task state, or process authority.
Restoring display facts must not imply that a closed runner is still alive.
Observed spend remains a partial floor, never an invented lifetime cost.

## Implementation status

Implementation and verification are in progress under TASK-86. The approved
behavior above is the acceptance contract; it is not yet a claim of delivery.

## Proposed historical Codex metadata fallback — approval required

The app-server's stored-thread projection does not currently provide the context
reading needed for previously unobserved sessions. A metadata-only exception to
the protocol-only recovery constraint would recover that reading from the local
rollout path supplied by the app-server. Conversation rendering, pagination,
search and lifecycle control would remain protocol-owned.

The proposed reader would:

- Read only validated local session files, in bounded backward chunks, with a
  fixed total scan budget and a cache invalidated by file size and modification
  time. It would never buffer a whole large transcript or modify provider files.
- Extract the latest valid `token_count` context breakdown/window and available
  saved composer metadata. Ignore unrelated content and tolerate unknown records.
- Prefer current provider facts, then recoverable historical metadata, then
  retained SessionPlane facts according to freshness. Missing or malformed evidence
  would remain unavailable rather than become zero or a guessed permission mode.
- Avoid resuming a thread, starting a turn, or changing its configuration merely
  to display its saved state.

This exception couples a small metadata adapter to Codex's persisted record
format. Dedicated fixtures, bounded-read tests and graceful fallback would
contain that compatibility risk. Implementation is not authorized until this
exception is approved.
