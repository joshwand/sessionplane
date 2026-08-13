// How a sidecar transcript request travels from a row to the daemon and back.
// Roughly a third of subagents never get an agentId — no .meta.json beside the
// sidecar — so the row asks with the toolUseId of the Agent call instead, and
// the daemon resolves it from that call's result text.

import { describe, expect, it } from 'vitest';

import { RpcErrorCodes } from '@vsagent/protocol';

import { ChatPanels } from '../src/chat-panel.js';
import { DaemonRpcError } from '../src/daemon-client.js';

interface RecordedCall {
  method: string;
  params: unknown;
}

function harness(answer: (method: string, params: unknown) => unknown): {
  panels: ChatPanels;
  calls: RecordedCall[];
  posted: unknown[];
  panel: unknown;
} {
  const calls: RecordedCall[] = [];
  const posted: unknown[] = [];
  const client = {
    call: async (method: string, params: unknown): Promise<unknown> => {
      calls.push({ method, params });
      return answer(method, params);
    },
  };
  const panel = { webview: { postMessage: (message: unknown) => posted.push(message) } };
  const panels = new ChatPanels(
    {} as never,
    client as never,
    () => undefined,
  );
  return { panels, calls, posted, panel };
}

/** loadSubagentTranscript is private; the message router is the only caller. */
function load(
  panels: ChatPanels,
  panel: unknown,
  ref: { agentId?: string; toolUseId?: string },
): Promise<void> {
  return (
    panels as unknown as {
      loadSubagentTranscript: (
        sessionId: string,
        panel: unknown,
        ref: { agentId?: string; toolUseId?: string },
      ) => Promise<void>;
    }
  ).loadSubagentTranscript('s1', panel, ref);
}

const SUMMARY = { stepCount: 3, toolNames: ['Read'], status: 'ok' as const };

describe('reading a sidecar the row can only name by tool use id', () => {
  it('passes the toolUseId to the daemon and answers with the agentId it resolved', async () => {
    const { panels, calls, posted, panel } = harness(() => ({
      agentId: 'agent-resolved',
      toolUseId: 'toolu_1',
      items: [],
      summary: SUMMARY,
    }));
    await load(panels, panel, { toolUseId: 'toolu_1' });
    expect(calls).toEqual([
      { method: 'sessions.subagentTranscript', params: { sessionId: 's1', toolUseId: 'toolu_1' } },
    ]);
    expect(posted).toEqual([
      {
        type: 'subagentTranscript',
        agentId: 'agent-resolved',
        toolUseId: 'toolu_1',
        items: [],
        summary: SUMMARY,
      },
    ]);
  });

  it('forwards both identifiers when the row has both', async () => {
    const { panels, calls, panel } = harness(() => ({
      agentId: 'agent-1',
      items: [],
      summary: SUMMARY,
    }));
    await load(panels, panel, { agentId: 'agent-1', toolUseId: 'toolu_1' });
    expect(calls[0]?.params).toEqual({
      sessionId: 's1',
      agentId: 'agent-1',
      toolUseId: 'toolu_1',
    });
  });

  it('echoes the identifiers the request carried when the read fails', async () => {
    const { panels, posted, panel } = harness(() => {
      throw new DaemonRpcError(RpcErrorCodes.TaskNotFound, 'no sidecar');
    });
    await load(panels, panel, { toolUseId: 'toolu_1' });
    expect(posted).toEqual([
      {
        type: 'subagentTranscriptError',
        toolUseId: 'toolu_1',
        message:
          'No sidecar transcript exists for this subagent. A subagent writes one only once it starts working.',
      },
    ]);
  });
});
