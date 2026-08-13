// The exact SDKUserMessage shape ClaudeSdkRunner puts on its input stream.
//
// This is the only place the wire shape sent to @anthropic-ai/claude-agent-sdk
// is decided, and the SDK will not complain about a wrong one: a content block
// the Messages API does not recognize comes back as an assistant message
// reading "API Error: 400 ..." under a result whose subtype is still
// "success", so a regression here would look like a model answer.

import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';

import { ClaudeSdkRunner } from '../src/runners/claude-sdk.js';
import type { UserContentBlock } from '../src/attachments.js';
import type { RunnerEvents } from '../src/runners/runner.js';

const noopEvents: RunnerEvents = {
  onStatus: () => {},
  onDelta: () => {},
  onPermissionRequest: () => {},
  onPermissionResolved: () => {},
};

/** Read whatever the runner has queued for the SDK, without starting a query. */
function drainInput(runner: ClaudeSdkRunner): Promise<SDKUserMessage> {
  const queue = (runner as unknown as { input: AsyncIterable<SDKUserMessage> }).input;
  const iterator = queue[Symbol.asyncIterator]();
  return iterator.next().then((r) => r.value);
}

const imageBlock: UserContentBlock = {
  type: 'image',
  source: { type: 'base64', media_type: 'image/png', data: 'AAAA' },
};

describe('ClaudeSdkRunner.send', () => {
  it('sends a bare string when there are no attachments', async () => {
    const runner = new ClaudeSdkRunner(noopEvents);
    runner.send('plain turn');
    expect(await drainInput(runner)).toEqual({
      type: 'user',
      message: { role: 'user', content: 'plain turn' },
      parent_tool_use_id: null,
    });
  });

  it('sends a bare string when the attachment list is empty', async () => {
    const runner = new ClaudeSdkRunner(noopEvents);
    runner.send('plain turn', []);
    const message = await drainInput(runner);
    expect(message.message.content).toBe('plain turn');
  });

  it('puts the prose first and the attachments after it, in the order given', async () => {
    const runner = new ClaudeSdkRunner(noopEvents);
    const second: UserContentBlock = {
      type: 'document',
      source: { type: 'text', media_type: 'text/plain', data: 'selected' },
    };
    runner.send('look at these', [imageBlock, second]);
    const message = await drainInput(runner);
    expect(message.message.content).toEqual([
      { type: 'text', text: 'look at these' },
      imageBlock,
      second,
    ]);
  });

  it('omits the text block entirely when an attachment-only turn has no prose', async () => {
    // The Messages API refuses an empty text block, and the refusal arrives as
    // assistant prose beginning "API Error: 400" under a success result. Real
    // Claude Code writes this turn as the image block alone: across 1272
    // transcripts and 34,648 user block-array records, an empty text block
    // occurs zero times.
    const runner = new ClaudeSdkRunner(noopEvents);
    runner.send('', [imageBlock]);
    const message = await drainInput(runner);
    expect(message.message.content).toEqual([imageBlock]);
  });

  it('treats whitespace-only prose as no prose', async () => {
    const runner = new ClaudeSdkRunner(noopEvents);
    runner.send('   \n ', [imageBlock]);
    const message = await drainInput(runner);
    expect(message.message.content).toEqual([imageBlock]);
  });

  it('reports the turn as running either way', () => {
    const runner = new ClaudeSdkRunner(noopEvents);
    runner.send('go', [imageBlock]);
    expect(runner.status).toBe('running');
  });
});
