# Local daemon ownership and restart

Status: implemented in TASK-82 on 2026-09-16 (e175eb2, 8d2ac8a, 5a8fe19).
This documents the shipped local protocol; remote-daemon deployment remains
separate work under the web/remote design.

## Scope and prior behavior

VS Code windows share one local daemon per `SESSIONPLANE_HOME` (normally `~/.sessionplane`).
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

## Client connect and startup wait

A window's `DaemonClient` reads `daemon.json` and probes `/healthz`. When no
live daemon answers, it spawns one unless a daemon is plausibly already starting:
this client spawned within the base spawn wait, or `daemon.lock` names an owner
whose PID is alive. The client checks only PID liveness, not the start stamp, so
a recycled PID can lengthen a wait but cannot outlast the cap. A window that loses
the spawn race therefore waits for the winner instead of spawning a contender
that would lose the lock and exit. Because the lock outlives a crashed or killed
daemon, a live owner suppresses spawning only until one wait has run out with no
daemon answering; the next attempt spawns regardless, and that contender either
reclaims a stale lock or exits as the loser. After a timed-out wait that followed
its own spawn, the client allows one further base wait before spawning again.

The spawn wait polls registration and health for a base 15 seconds, extended up
to 60 seconds while `daemon.lock` has a live owner. Startup can be slow when many
extension hosts cold-start together; one observed daemon took about 7 seconds to
listen.

Extension activation uses `connectWithRetry()`. A failed first connect enters the
same capped exponential backoff as a dropped socket and continues until connected
or disposed. The sidebar reports a startup problem only after 45 seconds of
continuous failure (`onConnectStalled`, fired once per failing run); a later
successful connect replaces that message with the session list. Concurrent `connect()` calls share one
in-flight attempt, and at most one retry timer is pending; it is cleared on
connect, successful open, and dispose. A disposed client abandons an in-flight
attempt before spawning or opening a socket. `restartDaemon()` still calls
`connect()` directly and surfaces its failure to the caller.

## Legacy state migration

Before resolving its environment, creating the state directory or taking the
startup lock, the daemon runs `state-migration.ts` once. When `SESSIONPLANE_HOME`
is unset, `~/.vsagent` exists and `~/.sessionplane` does not, it renames the old
directory into place with a single same-filesystem `rename`; there is no copy
fallback. It first confirms that nothing from the old installation is alive: the
old `daemon.json` daemon (pid, `/healthz`, and a start-time check against
`startedAt` on macOS), every `daemon.lock` owner (pid plus recorded `procStart`),
and every `jobs/*/supervisor.json` supervisor (`verifyProcessIdentity`).
Liveness it cannot establish counts as alive. Per-session runner supervisors
under `supervisor/` are not scanned because nothing in production starts them.
After a successful move it removes dead `vsagent-codex-*` socket directories
under the temp directory. If a concurrent daemon already moved the directory, the
loser treats the migration as done.

If anything may still be running, or the rename fails, the daemon creates
nothing, writes a `SESSIONPLANE_STATE_MIGRATION_REFUSED:` line to stderr and
exits 1. The extension spawns the daemon with stderr piped (drained, size-capped,
unref'd), fails the connect as soon as that line appears, and shows the message
once per distinct text as an error notification, sidebar message and output
line; the normal retry backoff continues, so the daemon starts once the old one
is stopped. VS Code settings, globalState and secrets are outside this migration.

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
