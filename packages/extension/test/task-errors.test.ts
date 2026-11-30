// The wording behind the two delegated-task controls: which daemon refusals
// the user is told apart, and what a row shows for anything else.

import { describe, expect, it } from 'vitest';

import { RpcErrorCodes } from '@sessionplane/protocol';

import { DaemonRpcError } from '../src/daemon-client.js';
import {
  sendFailureMessage,
  stopTaskFailureMessage,
  subagentTranscriptFailureMessage,
} from '../src/task-errors.js';

describe('stopTaskFailureMessage', () => {
  it('says the task already finished when the daemon has no live task under that id', () => {
    const message = stopTaskFailureMessage(
      new DaemonRpcError(RpcErrorCodes.TaskNotFound, 'no live task fc2'),
    );
    expect(message).toBe('That task has already finished, so there was nothing left to stop.');
  });

  it('says there is no runner when the session is not attached', () => {
    // Distinguishable from an already-finished task on purpose: no runner
    // means every other Cancel on screen is equally dead.
    const message = stopTaskFailureMessage(
      new DaemonRpcError(RpcErrorCodes.NotAttached, 'session has no runner'),
    );
    expect(message).toBe('This session has no running agent. Its tasks ended when the runner did.');
    expect(message).not.toBe(
      stopTaskFailureMessage(new DaemonRpcError(RpcErrorCodes.TaskNotFound, 'gone')),
    );
  });

  it('tells the user to restart a daemon that predates the RPC', () => {
    expect(
      stopTaskFailureMessage(new DaemonRpcError(RpcErrorCodes.MethodNotFound, 'unknown method')),
    ).toContain('Restart the daemon');
  });

  it('carries the daemon message through for anything else', () => {
    expect(
      stopTaskFailureMessage(new DaemonRpcError(RpcErrorCodes.InternalError, 'substrate exploded')),
    ).toBe('Could not stop the task: substrate exploded');
  });

  it('handles a failure that is not an rpc error at all', () => {
    expect(stopTaskFailureMessage(new Error('rpc timeout'))).toBe(
      'Could not stop the task: rpc timeout',
    );
    expect(stopTaskFailureMessage('not connected')).toBe(
      'Could not stop the task: not connected',
    );
  });
});

describe('subagentTranscriptFailureMessage', () => {
  it('explains a missing sidecar rather than reporting a generic failure', () => {
    const message = subagentTranscriptFailureMessage(
      new DaemonRpcError(RpcErrorCodes.TaskNotFound, 'no sidecar for agent-7'),
    );
    expect(message).toContain('No sidecar transcript exists');
  });

  it('tells a detached session apart from a missing sidecar', () => {
    const noRunner = subagentTranscriptFailureMessage(
      new DaemonRpcError(RpcErrorCodes.NotAttached, 'session has no runner'),
    );
    expect(noRunner).toContain('no running agent');
    expect(noRunner).not.toBe(
      subagentTranscriptFailureMessage(
        new DaemonRpcError(RpcErrorCodes.TaskNotFound, 'no sidecar'),
      ),
    );
  });

  it('tells the user to restart a daemon that predates the RPC', () => {
    expect(
      subagentTranscriptFailureMessage(
        new DaemonRpcError(RpcErrorCodes.MethodNotFound, 'unknown method'),
      ),
    ).toContain('Restart the daemon');
  });

  it('answers the two codes the read really throws instead of leaking a daemon string', () => {
    // server.subagentTranscript throws SessionNotFound and InvalidParams; both
    // used to fall through to a default that printed the daemon's own message.
    const gone = subagentTranscriptFailureMessage(
      new DaemonRpcError(RpcErrorCodes.SessionNotFound, 'session s9 not in the index'),
    );
    expect(gone).toBe(
      'This session is no longer known to the daemon, so its subagent transcripts cannot be read.',
    );
    const bad = subagentTranscriptFailureMessage(
      new DaemonRpcError(
        RpcErrorCodes.InvalidParams,
        'sessions.subagentTranscript needs an agentId or a toolUseId',
      ),
    );
    expect(bad).toBe('This subagent could not be identified, so its transcript could not be read.');
    for (const message of [gone, bad]) {
      expect(message).not.toContain('sessions.subagentTranscript');
      expect(message).not.toContain('not in the index');
    }
  });

  it('says something a person can read for anything else, leaving the raw error to the log', () => {
    const message = subagentTranscriptFailureMessage(
      new DaemonRpcError(RpcErrorCodes.InternalError, 'EACCES'),
    );
    expect(message).toBe('Could not read the subagent transcript. The SessionPlane log has the details.');
    expect(subagentTranscriptFailureMessage(new Error('socket hang up'))).toBe(message);
  });
});

describe('sendFailureMessage', () => {
  it('repeats the daemon wording for a refused attachment, index and all', () => {
    const message = sendFailureMessage(
      new DaemonRpcError(
        RpcErrorCodes.InvalidParams,
        'attachment 2: 6291456 bytes exceeds the 5242880-byte per-attachment limit',
      ),
    );
    expect(message).toBe(
      'That message was not sent. attachment 2: 6291456 bytes exceeds the 5242880-byte per-attachment limit',
    );
  });

  it('says the message never left when the session has no runner', () => {
    expect(sendFailureMessage(new DaemonRpcError(RpcErrorCodes.NotAttached, 'no runner'))).toBe(
      'This session has no running agent, so the message was not sent. Try again to restart it.',
    );
  });

  it('reports anything else with the underlying failure', () => {
    expect(sendFailureMessage(new Error('socket hang up'))).toBe(
      'Could not send the message: socket hang up',
    );
  });
});
