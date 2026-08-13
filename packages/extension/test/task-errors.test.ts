// The wording behind the two delegated-task controls: which daemon refusals
// the user is told apart, and what a row shows for anything else.

import { describe, expect, it } from 'vitest';

import { RpcErrorCodes } from '@vsagent/protocol';

import { DaemonRpcError } from '../src/daemon-client.js';
import { stopTaskFailureMessage, subagentTranscriptFailureMessage } from '../src/task-errors.js';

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

  it('carries the daemon message through for anything else', () => {
    expect(
      subagentTranscriptFailureMessage(new DaemonRpcError(RpcErrorCodes.InternalError, 'EACCES')),
    ).toBe('Could not read the subagent transcript: EACCES');
  });
});
