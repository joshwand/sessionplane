import { beforeEach, describe, expect, it, vi } from 'vitest';

import { RpcErrorCodes, type Session } from '@sessionplane/protocol';

import { DaemonRpcError } from '../src/daemon-client.js';
import { restartDaemonFromCommand } from '../src/extension.js';
import { window } from './vscode-stub.js';

type RestartClient = Parameters<typeof restartDaemonFromCommand>[0];

function clientFor(sessions: Session[], restart = vi.fn<RestartClient['restartDaemon']>().mockResolvedValue()): RestartClient {
  return {
    call: vi.fn().mockResolvedValue(sessions),
    restartDaemon: restart,
  } as unknown as RestartClient;
}

describe('restartDaemonFromCommand', () => {
  beforeEach(() => {
    window.warnings.length = 0;
    window.errors.length = 0;
  });

  it('restarts an idle daemon directly', async () => {
    const restart = vi.fn<RestartClient['restartDaemon']>().mockResolvedValue();
    await restartDaemonFromCommand(clientFor([], restart), vi.fn());

    expect(restart).toHaveBeenCalledTimes(1);
    expect(restart).toHaveBeenCalledWith(false);
    expect(window.warnings).toEqual([]);
  });

  it('lets the user cancel a restart that would interrupt a live turn', async () => {
    const restart = vi.fn<RestartClient['restartDaemon']>().mockResolvedValue();
    await restartDaemonFromCommand(clientFor([{
      liveness: 'attached', status: 'running',
    } as Session], restart), vi.fn());

    expect(restart).not.toHaveBeenCalled();
    expect(window.warnings).toHaveLength(1);
  });

  it('forces a confirmed restart of a live turn', async () => {
    const previousWarning = window.showWarningMessage;
    window.showWarningMessage = (() => Promise.resolve('Restart anyway')) as typeof window.showWarningMessage;
    const restart = vi.fn<RestartClient['restartDaemon']>().mockResolvedValue();

    try {
      await restartDaemonFromCommand(clientFor([{
        liveness: 'attached', status: 'needs-input',
      } as Session], restart), vi.fn());

      expect(restart).toHaveBeenCalledTimes(1);
      expect(restart).toHaveBeenCalledWith(true);
    } finally {
      window.showWarningMessage = previousWarning;
    }
  });

  it('offers a forced retry when a turn begins during an idle restart', async () => {
    const previousWarning = window.showWarningMessage;
    window.showWarningMessage = (() => Promise.resolve('Restart anyway')) as typeof window.showWarningMessage;
    const restart = vi.fn<RestartClient['restartDaemon']>()
      .mockRejectedValueOnce(new DaemonRpcError(RpcErrorCodes.DaemonBusy, 'turn started'))
      .mockResolvedValueOnce();

    try {
      await restartDaemonFromCommand(clientFor([], restart), vi.fn());

      expect(restart.mock.calls).toEqual([[false], [true]]);
      expect(window.errors).toEqual([]);
    } finally {
      window.showWarningMessage = previousWarning;
    }
  });

  it('surfaces a restart failure after the daemon rejects shutdown', async () => {
    const restart = vi.fn<RestartClient['restartDaemon']>()
      .mockRejectedValue(new DaemonRpcError(RpcErrorCodes.InternalError, 'shutdown failed'));
    const log = vi.fn();

    await restartDaemonFromCommand(clientFor([], restart), log);

    expect(log).toHaveBeenCalledWith('daemon restart failed: shutdown failed');
    expect(window.errors).toEqual(['SessionPlane: daemon restart failed — see the SessionPlane output.']);
  });
});
