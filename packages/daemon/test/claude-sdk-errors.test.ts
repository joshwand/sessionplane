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
