/**
 * Daemon-side client for a runner supervisor.  Knows the socket protocol and
 * nothing about the child's own protocol; output is delivered as raw bytes.
 */
import { spawn } from 'node:child_process';
import { connect, type Socket } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import {
  FrameDecoder, encodeFrame, nextOffset,
  type ExitInfo, type ExitReason, type OutputStream,
} from './protocol.js';
import type { RunnerSupervisorConfig, SupervisorReady } from './runner-supervisor.js';

const DEFAULT_CONNECT_TIMEOUT_MS = 5_000;
const CONNECT_RETRY_INTERVAL_MS = 25;
const LAUNCH_TIMEOUT_MS = 10_000;

export interface OutputChunk {
  stream: OutputStream;
  /** Log offset of this chunk; acknowledge `nextOffset` once it is processed. */
  offset: number;
  nextOffset: number;
  data: Buffer;
}

/**
 * Registered at connect time so replayed output, which can arrive in the same
 * socket read as the attach reply, is never missed.
 */
export interface SupervisorHandlers {
  output: (chunk: OutputChunk) => void;
  exit?: (info: ExitInfo & { endOffset: number; reason: ExitReason }) => void;
  /** The socket closed or errored; the child is unaffected. */
  close?: (error?: Error) => void;
}

export interface ConnectOptions {
  socketPath: string;
  /** The supervisor's per-launch token (status.json `token`, or `SupervisorReady.token`). */
  token?: string;
  /** Replay starts here; 0 replays the whole log. */
  ackedOffset?: number;
  handlers: SupervisorHandlers;
  /** Retries refused/missing sockets for this long (default 5s). */
  connectTimeoutMs?: number;
}

export class SupervisorConnectionError extends Error {}

/**
 * The requested replay offset predates the supervisor's log retention.  Nothing was
 * replayed.  Re-attach with `ackedOffset: earliestOffset` to continue from the oldest
 * retained output, accepting that output before it is lost.
 */
export class SupervisorRetentionError extends SupervisorConnectionError {
  constructor(readonly requestedOffset: number, readonly earliestOffset: number, readonly endOffset: number) {
    super(`Offset ${requestedOffset} is older than the retained log, which starts at ${earliestOffset}.`);
  }
}

export class RunnerSupervisorClient {
  private constructor(private readonly socket: Socket, readonly childPid: number | undefined, readonly replayEndOffset: number) {}

  /** Connects (with retry), attaches at `ackedOffset`, and resolves once the supervisor accepts the attach. */
  static async connect(options: ConnectOptions): Promise<RunnerSupervisorClient> {
    const deadline = Date.now() + (options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS);
    for (;;) {
      try { return await attachOnce(options); }
      catch (error) {
        const retryable = error instanceof Error && ['ENOENT', 'ECONNREFUSED'].includes((error as NodeJS.ErrnoException).code ?? '');
        if (!retryable || Date.now() >= deadline) throw error;
        await delay(CONNECT_RETRY_INTERVAL_MS);
      }
    }
  }

  write(data: Buffer | string): void {
    this.socket.write(encodeFrame({ type: 'input', data: typeof data === 'string' ? Buffer.from(data) : data }));
  }

  /** Tells the supervisor everything below `offset` has been durably consumed. */
  ack(offset: number): void {
    this.socket.write(encodeFrame({ type: 'ack', offset }));
  }

  /** Asks the supervisor to terminate its child and exit; the exit frame follows. */
  stop(): void {
    this.socket.write(encodeFrame({ type: 'stop' }));
  }

  /** Detaches; the supervisor and its child keep running. */
  close(): void { this.socket.destroy(); }

  /** @internal */
  static wrap(socket: Socket, childPid: number | undefined, replayEndOffset: number): RunnerSupervisorClient {
    return new RunnerSupervisorClient(socket, childPid, replayEndOffset);
  }
}

function attachOnce(options: ConnectOptions): Promise<RunnerSupervisorClient> {
  return new Promise((resolve, reject) => {
    const socket = connect(options.socketPath);
    const decoder = new FrameDecoder();
    let attached = false;
    const fail = (error: Error): void => {
      socket.destroy();
      if (attached) options.handlers.close?.(error); else reject(error);
    };
    socket.once('connect', () => socket.write(encodeFrame({ type: 'attach', ackedOffset: options.ackedOffset ?? 0, ...(options.token === undefined ? {} : { token: options.token }) })));
    socket.on('data', (chunk) => {
      try {
        for (const frame of decoder.push(chunk)) {
          if (frame.type === 'attached') {
            attached = true;
            resolve(RunnerSupervisorClient.wrap(socket, frame.childPid, frame.endOffset));
          } else if (frame.type === 'output') {
            options.handlers.output({ stream: frame.stream, offset: frame.offset, nextOffset: nextOffset(frame.offset, frame.data.length), data: frame.data });
          } else if (frame.type === 'exit') {
            options.handlers.exit?.({ code: frame.code, signal: frame.signal, endOffset: frame.endOffset, reason: frame.reason });
          } else if (frame.type === 'retention-gap') {
            fail(new SupervisorRetentionError(frame.requestedOffset, frame.earliestOffset, frame.endOffset));
          } else if (frame.type === 'error') {
            fail(new SupervisorConnectionError(frame.message));
          }
        }
      } catch (error) { fail(error instanceof Error ? error : new Error(String(error))); }
    });
    socket.on('error', fail);
    socket.on('close', () => { if (attached) options.handlers.close?.(); else reject(new SupervisorConnectionError('Supervisor closed before attach completed.')); });
  });
}

export interface LaunchOptions {
  /** Absolute path of the bundled `runner-supervisor-main` script. */
  supervisorScript: string;
  config: RunnerSupervisorConfig;
}

/** Starts a detached supervisor that outlives this process; resolves once it is listening. */
export async function launchRunnerSupervisor(options: LaunchOptions): Promise<SupervisorReady> {
  const supervisor = spawn(process.execPath, [options.supervisorScript, '--runner-supervisor'], {
    detached: true,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  const ready = await new Promise<SupervisorReady>((resolve, reject) => {
    const timer = setTimeout(() => reject(new SupervisorConnectionError('Supervisor did not become ready.')), LAUNCH_TIMEOUT_MS);
    supervisor.once('message', (message) => { clearTimeout(timer); resolve(message as SupervisorReady); });
    supervisor.once('error', (error) => { clearTimeout(timer); reject(error); });
    supervisor.once('exit', () => { clearTimeout(timer); reject(new SupervisorConnectionError('Supervisor exited before becoming ready.')); });
    supervisor.send(options.config);
  });
  supervisor.removeAllListeners();
  supervisor.disconnect();
  supervisor.unref();
  return ready;
}
