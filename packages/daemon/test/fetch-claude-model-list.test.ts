// TASK-97 review fix: fetchClaudeModelList's own timeout must reject its
// returned promise AND abort the underlying SDK query so the CLI child
// process is torn down for certain -- a timeout that only rejected the
// outer promise while `await handle.supportedModels()` stayed pending would
// leak that process for the daemon's whole remaining lifetime (the bug this
// test guards against). Mocks the SDK's `query()` so no real Claude process
// is ever spawned.

import { tmpdir } from 'node:os';

import { describe, expect, it, vi } from 'vitest';

interface FakeQueryCall {
  options: { abortController?: AbortController };
  interruptCalled: boolean;
}

let lastCall: FakeQueryCall | undefined;

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@anthropic-ai/claude-agent-sdk')>();
  return {
    ...actual,
    query: vi.fn((params: { options: { abortController?: AbortController } }) => {
      let interrupted = false;
      let resolveNext: ((result: IteratorResult<unknown>) => void) | undefined;
      const call: FakeQueryCall = { options: params.options, interruptCalled: false };
      lastCall = call;
      return {
        [Symbol.asyncIterator]() {
          return {
            next: (): Promise<IteratorResult<unknown>> => {
              if (interrupted) return Promise.resolve({ value: undefined, done: true });
              return new Promise((resolve) => {
                resolveNext = resolve;
              });
            },
          };
        },
        // Never resolves: simulates a wedged control request, the case the
        // timeout exists to bound.
        supportedModels: () => new Promise(() => undefined),
        interrupt: async () => {
          interrupted = true;
          call.interruptCalled = true;
          resolveNext?.({ value: undefined, done: true });
        },
      };
    }),
  };
});

describe('fetchClaudeModelList timeout', () => {
  it('rejects at the timeout bound and aborts the underlying query', async () => {
    const { fetchClaudeModelList } = await import('../src/runners/claude-sdk.js');

    await expect(fetchClaudeModelList(tmpdir(), 30)).rejects.toThrow(/timed out/);

    expect(lastCall?.options.abortController).toBeInstanceOf(AbortController);
    expect(lastCall?.options.abortController?.signal.aborted).toBe(true);
    expect(lastCall?.interruptCalled).toBe(true);
  });
});
