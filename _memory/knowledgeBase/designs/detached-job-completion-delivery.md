# Detached-job completion delivery

Status: proposed; TASK-17.5. Extends [detached work](m3-detached-work.md).
No implementation is shipped. Periodic sampling remains separately gated.

## Smallest useful behavior

A managed detached job can request a visible completion message in its originating
agent conversation. This lets the agent react to a finished build or test run
without someone clicking Sample.

- Add one opt-in at job creation: send the result on exit. Default off; existing
  jobs are unchanged. Require an originating session when enabled.
- On verified exit, launch failure or requested stop, send the job label, actual
  exit status/reason and a bounded output sample through the existing visible
  job-delivery path. Unknown/lost state is not a completion result.
- Deliver the exit facts even if there is no output or the output was already
  sampled. Explain missing or truncated output using existing sample formatting.
- Target only the originating session. If it is busy or unattached, leave the
  result pending until it becomes attached and idle. Never interrupt or resume it.
  Opting in permits a new agent turn when that session is idle.
- Use the existing dock feedback to distinguish a pending result from confirmed
  delivery and to explain a delivery failure. Manual Feed remains available.

This option is independent of output sampling: sampling off does not disable an
explicitly requested completion message. It does not enable periodic sampling.
Provider-owned subagents and observed/adopted processes are outside this feature.

## Reuse and essential correctness

Current manual delivery requires an attached, idle runner and confirms acceptance
through the provider transcript. Reuse that path, its serialization, receipt
reconciliation, bounded sample builder and output-watermark rules. Do not create
another queue, output format or acknowledgement policy for completion messages.

Persist the creation option and enough completion-receipt identity to distinguish
an unsent result from a confirmed one. Output cursors alone are insufficient:
a job can finish without producing any new bytes. Repeated terminal events and
daemon recovery must not resend a confirmed completion. An ambiguous provider send
uses the existing uncertain-delivery handling, not a blind retry.

Use retained job state to find eligible unsent results on terminal events, daemon
recovery and target availability changes. No periodic retry scheduler is required.
If a delivery attempt is refused before dispatch, leave it pending with the reason;
a later availability change or explicit retry can try again. Pending work expires
with existing job retention; this feature adds no retention store or expiry policy.

Read output through the existing supervisor/store lifecycle. Do not add a capture
deadline or promise that all inherited output handles have closed. Report the
verified process outcome with currently available output; late output remains
readable without generating another completion message. Reuse existing truncation
and missing-output explanations.

## Verification

Focused tests cover normal exit, failure and stop; an empty or previously sampled
log; busy-to-idle delivery; recovery without duplicate completion; and an ambiguous
send. Verify concurrent manual sampling through the shared delivery coordinator.
Exercise the complete path once in an Extension Host/provider check to confirm
that the message is visible and the agent can respond.

## Deferred scope

No target picker or retargeting, runtime enable/disable workflow, bespoke delivery
state dashboard, background retry timer, new busy-session queue, output-drain timer,
custom retention, or periodic-sampling coordination beyond the shared delivery
contract. Add these only if actual use demonstrates a need.
