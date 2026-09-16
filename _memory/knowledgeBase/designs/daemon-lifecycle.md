# Local daemon ownership and restart

Status: implemented in TASK-82 on 2026-09-16 (43fd9d0, 44ff881, d17c669).
This documents the shipped local protocol; remote-daemon deployment remains
separate work under the web/remote design.

## Scope and prior behavior

VS Code windows share one local daemon per `VSAGENT_HOME` (normally `~/.vsagent`).
Clients discover its random loopback RPC port and bearer token through
`daemon.json`; the file is private (0600). A window is a client, not a daemon owner.

TASK-43 added ownership-aware registration cleanup and a periodic watchdog:
orphan daemons retire once work drains and clients reconnect to the registered
daemon. This repairs a split after it happens. It did not serialize startup:
multiple processes could pass the registration check before any published its
registration. On 2026-09-16, four daemons logged their listening ports in the same
millisecond; the watchdog later retired three.

## Exclusive ownership protocol

A daemon claims a lifetime `daemon.lock` directory before constructing or
listening with its server. The contender prepares a private directory containing
a complete process-identity record under a unique owner filename, then atomically
renames that nonempty directory into place. A valid published lock is never
empty; an existing nonempty lock prevents another claim.

The record contains the PID and, when available, a process-start stamp. Start
stamps use a stable locale and timezone. An unavailable stamp does not prevent
startup, but a live PID without a comparable stamp cannot be reclaimed. A
confirmed absent PID is sufficient proof that its old record is stale.

Only proven-dead ownership is eligible for recovery. Recovery removes the exact
owner filename that was checked, then attempts to remove the empty directory.
It never recursively deletes or renames the canonical lock. A successor's
different owner filename makes that directory nonempty, preventing a delayed
cleanup from deleting the successor. Malformed or uncertain ownership is
preserved rather than taken over. An abandoned private preparation directory
does not own the canonical lock.

The winner holds ownership through registration publication, server lifetime,
server shutdown, and conditional registration cleanup. Repeated shutdown
requests share one teardown; shutdown also drains any in-progress watchdog
check before removing registration or releasing ownership. A crash leaves a recoverable owner record;
another contender must prove its owner dead before claiming ownership.

Registration publication uses a private temporary file and atomic rename so
clients cannot discover a partially written JSON record.

The watchdog remains recovery for registration damage and legacy splits. It
must not publish a registration without ownership, and orphan retirement must
preserve both running work and sessions waiting for user input.

## Build changes and legacy windows

The extension detects disagreement between the registered daemon's build stamp
and its bundled stamp. Restart requests use the daemon shutdown RPC and respect
busy-work refusal; restarting a window alone does not replace a shared daemon.

An extension host already loaded from an older installation can still launch
its old bundle. Legacy bundles do not participate in the new ownership protocol.
All old VS Code windows must be reloaded (or VS Code quit and reopened) to adopt
the installed version before a daemon restart can reliably use the new bundle.
The new lock is not a claim of version arbitration across unmodified legacy code.

## Verification

Registration tests cover election/release, stale identity recovery, unknown
ownership, publication gating, and draining an in-progress watchdog check.
Built-process tests launch four contenders and assert exactly one serves and
publishes; losing children never log a listening banner. They kill the winner
and repeat with four recovery contenders, then separately cover failed
registration publication and an unrelated process reusing a stale recorded PID.
These tests use fixture homes and do not stop the user's running daemon.
