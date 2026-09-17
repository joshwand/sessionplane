# Detached-job completion delivery

Status: proposed; tracked by TASK-17.5. This specification does not enable delivery
or constitute acceptance of periodic sampling. The parent contract is
[detached work](m3-detached-work.md).

## Purpose and current boundary

A detached build or test run should be able to report its result to its agent when
it finishes, without requiring someone to click Sample or waiting for a timer.
Current job exit handling updates job state and output; conversation delivery is
explicit through `jobs.sample` or `jobs.feedToSession`. The existing provider
delivery path requires an attached, idle runner and confirms the message through
the authoritative transcript feed. It does not provide a durable busy-session queue.

This feature adds an exit trigger for managed process jobs. Provider-owned subagent
completion remains the provider's responsibility. Observed/adopted jobs are outside
the initial scope because process disappearance does not prove an exit result.
Terminal log access and periodic sampling are independent features.

## Configuration and visible behavior

- Proposed policy: a separate per-job “Send result on exit” option, default off
  for existing and newly created jobs. Enabling it authorizes automatic delivery
  into the selected conversation, including an agent turn when that target is idle.
- Resolve the target explicitly when enabling; the originating session may be the
  suggested target. Never silently substitute another conversation. Expose the
  same policy to supported job-creation/configuration RPCs and the dock.
- Output sampling retains its own off/manual/periodic setting. Sampling off does
  not override an explicitly enabled completion option, and enabling completion
  does not enable periodic delivery. The UI must make the distinction clear.
- For a nonterminal job, enabling arms its next verified terminal outcome.
  Enabling after completion does not backfill old results; manual Feed remains
  available. A previously armed outcome discovered during recovery is eligible.
- The dock shows the selected target and delivery state: armed, pending with a
  reason, delivered, uncertain, cancelled or expired. Disabled capability on an
  older daemon is distinguishable from a user choosing off.
- Target selection is fixed once an outcome is pending. Changing the target for
  that outcome requires cancelling unsent delivery and explicitly feeding the
  result to the new target; it cannot silently deliver the same result elsewhere.

## Trigger and result content

Trigger on a verified managed-job transition to `exited`, `failed` (including
launch failure), or `stopped`. Repeated observations of the same terminal execution
do not create new completion notifications. `lost`, stale and unknown state never
become fabricated successful or failed completion.

Publish after the supervisor's final capture is drained or an explicit bounded
capture deadline is reached. Do not equate a child exit event with output EOF:
inherited output handles can remain open. At the deadline, report capture as
incomplete and leave later output available for manual inspection/sampling. Do not
send a second completion notification when late output arrives.

The visible message is attributed as automated detached-job completion and includes
job identity/label, command/cwd, actual terminal state, available exit code or signal,
termination reason and timestamps. Include bounded unread output through a captured
end cursor, retaining stream labels and explicit truncation/retention notices.
No output, no new output, unavailable output and incomplete capture have distinct
wording. Completion must still be delivered when output is empty or already sampled.
The message carries process facts, not an invented interpretation that the task
succeeded. It uses the normal visible provider transcript path, never hidden context.

## Pending delivery and recovery

Persist the eligible terminal outcome and its delivery intent before dispatch.
Deliver only while the exact target is attached, idle and not switching providers.
A busy, unattached or temporarily unavailable target leaves durable pending work;
do not interrupt it, start a second runner or automatically resume it. Retry when
target availability changes, with bounded backoff for transient failures. Pending
work is not represented as an accepted message in the conversation's send queue.

Disabling cancels an unsent intent. Once provider dispatch has occurred, disabling
cannot retract the message or turn an uncertain attempt into safe-to-resend work.
Surface that distinction. Pending delivery must respect retention/storage limits:
expired pending output is reported explicitly, never silently marked delivered.
Terminal metadata sufficient to explain expiry follows the existing retirement
policy; this feature does not grant unlimited job/output retention.

## Receipts, watermarks and concurrent sends

Completion identity is the managed execution plus its terminal outcome and fixed
target, not an output cursor. A durable completion receipt is necessary even when
zero bytes are delivered. Reuse the existing durable delivery coordination and
authoritative transcript evidence; a successful send call alone is not confirmation.

Coordinate completion, manual Feed/Sample and any future periodic sender through
the same per-job/per-target serialization and watermark rules. Re-read the output
watermark at admission so concurrent manual delivery cannot cause stale output to
be resent. A manual sample does not by itself satisfy the completion notification:
the exit facts must still be reported, possibly with no new output.

Use a bounded contiguous unread range under the output store's cursor rules and
acknowledge only confirmed delivered output. If more unread output remains, say so
and retain it for subsequent manual sampling; do not silently advance through an
undelivered tail or automatically emit an unbounded sequence of messages. Existing
retention gaps stay explicit. Completion confirmation and output acknowledgement
must recover together without using one as a substitute for the other.

After a crash, reconcile persisted receipts before attempting delivery. If the
provider may have accepted a message but acceptance cannot be proved, preserve an
uncertain state and require reconciliation rather than blind automatic resend.
The contract prevents duplicate confirmed completion; it does not claim universal
exactly-once delivery across ambiguous provider failures.

## Acceptance and implementation boundaries

Automated coverage must exercise successful exit, nonzero exit, launch failure,
requested stop, unknown/lost state, output EOF after process exit, capture timeout,
no output, previously sampled output, bounded output and retention gaps. Exercise
busy-to-idle and detach-to-attach transitions, disabling, restart before/after
dispatch, ambiguous receipt recovery, concurrent manual delivery and pending expiry.
A recorded Extension Host/provider check must demonstrate the visible completion
message, target behavior and dock feedback.

Implementation must reconcile the existing receipt schema and output ownership
contracts before choosing additive protocol fields. The current manual receipt
path alone does not supply status-only completion identity or durable pending retry.
Split execution work into bounded backend and UI deliverables when activating the
task; keep this document canonical. Proposed defaults and visible automatic-turn
behavior remain subject to design review before enablement. The separate periodic
delivery acceptance gate remains unchanged.
