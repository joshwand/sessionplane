/**
 * Generic per-session runner supervisor.  Holds one stdio child, appends all of
 * its output to an on-disk log, and serves a unix socket where a client attaches,
 * receives a replay from its last acknowledged offset followed by live output,
 * writes child stdin, and learns of the child's exit.  It never interprets the
 * bytes it carries; provider knowledge belongs to the client side.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { closeSync, fstatSync, openSync, readSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { join } from 'node:path';
import {
  FrameDecoder, MAX_RECORD_DATA_BYTES, ProtocolError, encodeFrame, encodeLogRecord, nextOffset, parseLogRecords,
  type ExitInfo, type OutputStream, type SupervisorFrame,
} from './protocol.js';

export const OUTPUT_LOG_FILE = 'output.log';
export const SOCKET_FILE = 'supervisor.sock';
export const EXIT_FILE = 'exit.json';
export const STATUS_FILE = 'status.json';
const DEFAULT_EXIT_LINGER_MS = 30_000;
const REPLAY_READ_BYTES = 256 * 1024;

export interface RunnerSupervisorConfig {
  /** Holds the log, socket and status files; created by the launcher. */
  directory: string;
  executable: string;
  args: string[];
  cwd: string;
  /** Child environment; delivered over IPC so values never appear in argv. */
  environment?: Record<string, string>;
  /** Overrides `<directory>/supervisor.sock` (unix socket paths are length limited). */
  socketPath?: string;
  /** How long to keep serving after the child exits so a client can collect the tail. */
  exitLingerMs?: number;
}

export interface SupervisorReady { type: 'ready'; pid: number; childPid: number | undefined; socketPath: string; }

class OutputLog {
  private readonly fd: number;
  size: number;
  constructor(path: string) {
    this.fd = openSync(path, 'a+');
    this.size = fstatSync(this.fd).size;
  }
  append(stream: OutputStream, data: Buffer): number {
    const offset = this.size;
    const record = encodeLogRecord(stream, data);
    let written = 0;
    while (written < record.length) written += writeSync(this.fd, record, written, record.length - written);
    this.size += record.length;
    return offset;
  }
  read(offset: number, length: number): Buffer {
    const buffer = Buffer.alloc(length);
    const count = readSync(this.fd, buffer, 0, length, offset);
    return buffer.subarray(0, count);
  }
  close(): void { closeSync(this.fd); }
}

export async function runRunnerSupervisor(config: RunnerSupervisorConfig): Promise<{ ready: SupervisorReady; finished: Promise<void> }> {
  const log = new OutputLog(join(config.directory, OUTPUT_LOG_FILE));
  const socketPath = config.socketPath ?? join(config.directory, SOCKET_FILE);
  rmSync(socketPath, { force: true });

  const child: ChildProcess = spawn(config.executable, config.args, {
    cwd: config.cwd,
    env: config.environment ?? (process.env as Record<string, string>),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const clients = new Set<Socket>();
  let exit: (ExitInfo & { endOffset: number }) | undefined;
  let lingerTimer: NodeJS.Timeout | undefined;
  let resolveFinished!: () => void;
  const finished = new Promise<void>((resolve) => { resolveFinished = resolve; });

  const send = (socket: Socket, frame: SupervisorFrame): void => { if (!socket.destroyed) socket.write(encodeFrame(frame)); };
  const exitFrame = (): SupervisorFrame => ({ type: 'exit', ...exit! });

  const capture = (stream: OutputStream) => (chunk: Buffer): void => {
    for (let at = 0; at < chunk.length; at += MAX_RECORD_DATA_BYTES) {
      const data = chunk.subarray(at, at + MAX_RECORD_DATA_BYTES);
      const offset = log.append(stream, data);
      for (const client of clients) send(client, { type: 'output', stream, offset, data });
    }
  };
  child.stdout!.on('data', capture('stdout'));
  child.stderr!.on('data', capture('stderr'));
  child.stdin!.on('error', () => { /* child closed stdin; its exit is reported separately */ });

  const shutdown = (): void => {
    if (lingerTimer) clearTimeout(lingerTimer);
    for (const client of clients) client.destroy();
    server.close();
    log.close();
    rmSync(socketPath, { force: true });
    resolveFinished();
  };
  const finish = (info: ExitInfo): void => {
    if (exit) return;
    exit = { ...info, endOffset: log.size };
    writeFileSync(join(config.directory, EXIT_FILE), JSON.stringify(exit));
    for (const client of clients) send(client, exitFrame());
    lingerTimer = setTimeout(shutdown, config.exitLingerMs ?? DEFAULT_EXIT_LINGER_MS);
  };
  child.on('error', (error) => { capture('stderr')(Buffer.from(`spawn failed: ${error.message}\n`)); finish({ code: null, signal: null }); });
  // 'close' fires after the stdio streams drain, so the exit offset covers all output.
  child.on('close', (code, signal) => finish({ code, signal }));

  // Replays [from, log.size) in order.  Runs synchronously so that nothing is
  // appended between the replay's end and the client joining the live set.
  const replay = (socket: Socket, from: number): void => {
    let offset = from;
    while (offset < log.size) {
      const bytes = log.read(offset, Math.min(REPLAY_READ_BYTES, log.size - offset));
      const records = parseLogRecords(bytes, offset);
      if (records.length === 0) throw new ProtocolError('Replay offset is not a record boundary.');
      for (const record of records) {
        send(socket, { type: 'output', ...record });
        offset = nextOffset(record.offset, record.data.length);
      }
    }
  };

  const server: Server = createServer((socket) => {
    const decoder = new FrameDecoder();
    let attached = false;
    socket.on('data', (chunk) => {
      try {
        for (const frame of decoder.push(chunk)) {
          if (frame.type === 'attach') {
            if (attached) throw new ProtocolError('Already attached.');
            if (frame.ackedOffset > log.size) throw new ProtocolError('Acknowledged offset is beyond the log.');
            attached = true;
            send(socket, { type: 'attached', startOffset: frame.ackedOffset, endOffset: log.size, childPid: child.pid });
            replay(socket, frame.ackedOffset);
            clients.add(socket);
            if (exit) send(socket, exitFrame());
          } else if (!attached) {
            throw new ProtocolError('Attach must be the first frame.');
          } else if (frame.type === 'input') {
            if (!exit) child.stdin!.write(frame.data);
          } else if (frame.type === 'ack') {
            // Retention is not implemented; acks carry no supervisor-side effect yet.
          } else {
            throw new ProtocolError('Unexpected frame from client.');
          }
        }
      } catch (error) {
        send(socket, { type: 'error', message: error instanceof Error ? error.message : String(error) });
        socket.end();
      }
    });
    socket.on('close', () => { clients.delete(socket); });
    socket.on('error', () => { /* a vanished client must never affect the child */ });
  });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(socketPath, resolve); });

  const ready: SupervisorReady = { type: 'ready', pid: process.pid, childPid: child.pid, socketPath };
  writeFileSync(join(config.directory, STATUS_FILE), JSON.stringify({ supervisorPid: process.pid, childPid: child.pid, socketPath }));
  return { ready, finished };
}
