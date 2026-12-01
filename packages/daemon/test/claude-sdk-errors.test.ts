// Result messages with subtype 'success' can still represent a failed API
// request. Exercise the runner's consumption boundary directly so the status
// detail that the daemon persists and logs is the SDK's actual diagnostic.

import { describe, expect, it } from 'vitest';

import { ClaudeSdkRunner } from '../src/runners/claude-sdk.js';
import type { RunnerEvents, RunnerStatusError } from '../src/runners/runner.js';

type Status = { status: string; detail?: string; error?: RunnerStatusError };

function result(fields: Record<string, unknown>): Record<string, unknown> {
  return {
    type: 'result',
    usage: {
      input_tokens: 0,
      output_tokens: 0,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    },
    modelUsage: {},
    ...fields,
  };
}

async function consume(runner: ClaudeSdkRunner, messages: readonly unknown[]): Promise<void> {
  const handle = {
    async *[Symbol.asyncIterator]() {
      yield* messages;
    },
  };
  await (runner as unknown as { consume(handle: never): Promise<void> }).consume(handle as never);
}

function capture(): { runner: ClaudeSdkRunner; statuses: Status[] } {
  const statuses: Status[] = [];
  const events: RunnerEvents = {
    onStatus: (status, detail, error) => statuses.push({ status, detail, error }),
    onDelta: () => {},
    onPermissionRequest: () => {},
    onPermissionResolved: () => {},
  };
  return { runner: new ClaudeSdkRunner(events), statuses };
}

function latestError(statuses: readonly Status[]): Status {
  const status = statuses.filter((entry) => entry.status === 'error').at(-1);
  expect(status).toBeDefined();
  return status!;
}

describe('ClaudeSdkRunner failed result diagnostics', () => {
  it('does not turn a successful result or ordinary assistant prose into an error', async () => {
    const { runner, statuses } = capture();
    runner.send('turn');
    await consume(runner, [
      { type: 'assistant', message: { content: [{ type: 'text', text: 'ordinary answer text' }] } },
      result({ subtype: 'success', is_error: false, result: 'ordinary answer text' }),
    ]);

    expect(statuses).toContainEqual({ status: 'idle', detail: undefined, error: undefined });
    expect(statuses.some((status) => status.status === 'error')).toBe(false);
  });

  it('reports custom-provider result text together with HTTP status and the SDK error code', async () => {
    const { runner, statuses } = capture();
    runner.send('first turn');
    await consume(runner, [
      { type: 'assistant', error: 'invalid_request', message: { content: [] } },
      result({ subtype: 'success', is_error: true, api_error_status: 400, result: 'Provider rejected key' }),
    ]);

    expect(latestError(statuses)).toEqual({
      status: 'error',
      detail: 'Provider rejected key (HTTP 400; error invalid_request)',
      error: { errorType: 'success', httpStatus: 400, errorCode: 'invalid_request' },
    });
  });

  it('uses text from an error-bearing assistant message when an API result has no text', async () => {
    const { runner, statuses } = capture();
    runner.send('turn');
    await consume(runner, [
      {
        type: 'assistant',
        error: 'overloaded',
        message: { content: [{ type: 'text', text: 'Custom gateway is overloaded' }] },
      },
      result({ subtype: 'success', is_error: true, api_error_status: 529, result: '   ' }),
    ]);

    expect(latestError(statuses).detail).toBe(
      'Custom gateway is overloaded (HTTP 529; error overloaded)',
    );
  });

  it('falls back to the harness failure subtype when it supplies no errors', async () => {
    const { runner, statuses } = capture();
    runner.send('turn');
    await consume(runner, [result({ subtype: 'error_max_turns', is_error: true, errors: [] })]);

    expect(latestError(statuses)).toMatchObject({
      detail: 'Claude SDK error: error_max_turns',
      error: { errorType: 'error_max_turns' },
    });
  });

  it('uses a generic fallback when a failed result supplies no diagnostic fields', async () => {
    const { runner, statuses } = capture();
    runner.send('turn');
    await consume(runner, [result({ subtype: 'success', is_error: true, result: '' })]);

    expect(latestError(statuses).detail).toBe('Claude SDK reported an error.');
  });

  it('does not reuse a prior turn\'s error code or ordinary assistant text', async () => {
    const { runner, statuses } = capture();
    runner.send('failed turn');
    await consume(runner, [
      {
        type: 'assistant',
        error: 'rate_limit',
        message: { content: [{ type: 'text', text: 'Prior turn was rate limited' }] },
      },
      result({ subtype: 'success', is_error: true, api_error_status: 429, result: '' }),
    ]);

    runner.send('next turn');
    await consume(runner, [
      { type: 'assistant', message: { content: [{ type: 'text', text: 'ordinary answer text' }] } },
      result({ subtype: 'success', is_error: true, api_error_status: 502, result: '' }),
    ]);

    expect(latestError(statuses)).toEqual({
      status: 'error',
      detail: 'Claude SDK error: HTTP 502',
      error: { errorType: 'success', httpStatus: 502 },
    });
  });
});

// TASK-102: denying a pending permission on SessionPlane's own interrupt() gives
// the CLI an abort reason of 'permission-stop', which the CLI (v2.1.283)
// reports as a turn-ending result of subtype 'error_during_execution' rather
// than a plain abort. That result arrives on the consume loop after
// interrupt() has already set the runner idle, so it must not be read as a
// fresh failure. interrupt() sets a private flag when a permission request
// was pending; these tests set that flag directly (the same way the
// suite above reaches the private `consume` method) rather than driving the
// full SDK permission callback, which claude-sdk-permissions.test.ts already
// covers end to end for interrupt() itself.
function setInterruptedWithPendingPermission(runner: ClaudeSdkRunner, value: boolean): void {
  (runner as unknown as { interruptedWithPendingPermission: boolean }).interruptedWithPendingPermission = value;
}

/**
 * Stands in for the `setStatus('idle')` that interrupt() itself performs
 * (claude-sdk.ts ~718) after denying pending permissions -- exercised end to
 * end, with the SDK's canUseTool callback and a real pendingPermissions
 * entry, in claude-sdk-permissions.test.ts's TASK-93 case. These tests only
 * need that one side effect reproduced so the suppressed result's status is
 * asserted against a runner in the same state production code leaves it in.
 */
function setStatusDirectly(runner: ClaudeSdkRunner, status: string): void {
  (runner as unknown as { setStatus(status: string): void }).setStatus(status);
}

describe('ClaudeSdkRunner interrupt-then-error_during_execution (TASK-102)', () => {
  it('treats error_during_execution as an ordinary interrupt when it follows a SessionPlane interrupt with a pending permission', async () => {
    const { runner, statuses } = capture();
    runner.send('turn');
    setStatusDirectly(runner, 'idle'); // what interrupt() itself already did
    setInterruptedWithPendingPermission(runner, true);
    await consume(runner, [
      result({
        subtype: 'error_during_execution',
        is_error: true,
        errors: ['[ede_diagnostic] result_type=user stop_reason=tool_use'],
      }),
    ]);

    // The suppressed result must not touch status at all: interrupt() already
    // left it at 'idle', and the consume loop ending afterward is the only
    // other transition (production's Query never ends on an ordinary
    // interrupt; this fake handle's finite message list does).
    expect(statuses).toEqual([
      { status: 'running', detail: undefined, error: undefined },
      { status: 'idle', detail: undefined, error: undefined },
      { status: 'exited', detail: undefined, error: undefined },
    ]);
  });

  it('still surfaces error_during_execution as an error when no SessionPlane interrupt preceded it', async () => {
    const { runner, statuses } = capture();
    runner.send('turn');
    await consume(runner, [
      result({
        subtype: 'error_during_execution',
        is_error: true,
        errors: ['[ede_diagnostic] result_type=user stop_reason=tool_use'],
      }),
    ]);

    expect(latestError(statuses)).toMatchObject({
      status: 'error',
      error: { errorType: 'error_during_execution' },
    });
  });

  it('suppresses a stale error_during_execution that arrives mid-replacement-turn without a spurious running->idle blip', async () => {
    const { runner, statuses } = capture();
    runner.send('turn');
    setInterruptedWithPendingPermission(runner, true);

    // interrupt-and-send's sendsAfterInterruptAck path (decision 6.3.A) sends
    // the replacement as soon as interrupt() resolves, without waiting for
    // idle -- so the replacement turn's own send() can happen, and even
    // start producing deltas (the message_start below), before the
    // interrupted turn's stale result arrives on the consume loop. The flag
    // must survive that send() and still catch the stale result when it
    // does arrive, and suppressing it must leave status alone rather than
    // forcing 'idle' mid-turn -- a real 'idle' belongs only to the
    // replacement turn's own result, once.
    runner.send('replacement turn');
    await consume(runner, [
      { type: 'stream_event', event: { type: 'message_start' } }, // replacement turn visibly under way
      result({ subtype: 'error_during_execution', is_error: true, errors: [] }), // stale: closes the interrupted turn
      { type: 'assistant', message: { content: [{ type: 'text', text: 'replacement answer' }] } },
      result({ subtype: 'success', is_error: false, result: 'replacement answer' }), // the replacement turn's own result
    ]);

    // Exactly one running->idle transition overall (from the initial send,
    // through the message_start and the suppressed stale result, to the
    // replacement's real completion) -- no idle in between, and no error.
    // The trailing 'exited' is this fake handle's finite message list ending
    // the consume loop, not part of the behavior under test.
    expect(statuses).toEqual([
      { status: 'running', detail: undefined, error: undefined },
      { status: 'idle', detail: undefined, error: undefined },
      { status: 'exited', detail: undefined, error: undefined },
    ]);
  });

  it('still surfaces a second, genuine error_during_execution on the replacement turn', async () => {
    const { runner, statuses } = capture();
    runner.send('turn');
    setInterruptedWithPendingPermission(runner, true);

    runner.send('replacement turn');
    await consume(runner, [
      result({ subtype: 'error_during_execution', is_error: true, errors: [] }), // stale: suppressed
      result({ subtype: 'error_during_execution', is_error: true, errors: ['a real failure'] }), // replacement turn's own
    ]);

    expect(latestError(statuses)).toMatchObject({
      status: 'error',
      error: { errorType: 'error_during_execution' },
    });
  });
});

// TASK-117: an error result leaves the CLI and the consume loop running, so it
// is reported recoverable; only a consume-loop throw is a lost transport.
describe('ClaudeSdkRunner error recoverability (TASK-117)', () => {
  function captureRecoverable(): { runner: ClaudeSdkRunner; flags: (boolean | undefined)[] } {
    const flags: (boolean | undefined)[] = [];
    const events: RunnerEvents = {
      onStatus: (status, _detail, _error, recoverable) => {
        if (status === 'error') flags.push(recoverable);
      },
      onDelta: () => {},
      onPermissionRequest: () => {},
      onPermissionResolved: () => {},
    };
    return { runner: new ClaudeSdkRunner(events), flags };
  }

  it('reports an error result as recoverable and keeps consuming later turns', async () => {
    const { runner, flags } = captureRecoverable();
    runner.send('turn');
    await consume(runner, [
      result({ subtype: 'error_during_execution', is_error: true, errors: [] }),
      result({ subtype: 'success', is_error: false, result: 'next turn ok' }),
    ]);

    expect(flags).toEqual([true]);
    expect(runner.status).toBe('exited');
  });

  it('lets a consume-loop failure through after a recoverable error', async () => {
    const { runner, flags } = captureRecoverable();
    runner.send('turn');
    const handle = {
      async *[Symbol.asyncIterator](): AsyncGenerator<unknown> {
        yield result({ subtype: 'error_during_execution', is_error: true, errors: [] });
        throw new Error('transport died');
      },
    };
    await (runner as unknown as { consume(handle: never): Promise<void> }).consume(handle as never);

    expect(flags).toEqual([true, undefined]);
  });

  it('reports a consume-loop failure as not recoverable', async () => {
    const { runner, flags } = captureRecoverable();
    const handle = {
      // eslint-disable-next-line require-yield
      async *[Symbol.asyncIterator](): AsyncGenerator<never> {
        throw new Error('transport died');
      },
    };
    await (runner as unknown as { consume(handle: never): Promise<void> }).consume(handle as never);

    expect(flags).toEqual([undefined]);
    expect(runner.status).toBe('error');
  });
});
