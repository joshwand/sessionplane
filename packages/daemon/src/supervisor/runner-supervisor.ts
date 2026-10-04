/**
 * Generic per-session runner supervisor.  Holds one stdio child, appends all of
 * its output to an on-disk log, and serves a unix socket where a client attaches,
 * receives a replay from its last acknowledged offset followed by live output,
 * writes child stdin, and learns of the child's exit.  It never interprets the
 * bytes it carries; provider knowledge belongs to the client side.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, closeSync, fstatSync, ftruncateSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type Server, type Socket } from 'node:net';
import { join } from 'node:path';
import {
  FrameDecoder, LOG_RECORD_HEADER_BYTES, MAX_RECORD_DATA_BYTES, ProtocolError, encodeFrame, encodeLogRecord, nextOffset, parseLogRecords,
  type ExitInfo, type ExitReason, type OutputStream, type SupervisorFrame,
} from './protocol.js';
import { processAlive, processStartTime } from './process-identity.js';

export const OUTPUT_LOG_FILE = 'output.log';
export const SOCKET_FILE = 'supervisor.sock';
export const EXIT_FILE = 'exit.json';
export const STATUS_FILE = 'status.json';
export const LOCK_FILE = 'supervisor.pid';
const DIRECTORY_MODE = 0o700;
const SOCKET_MODE = 0o600;
const FILE_MODE = 0o600;
/** sun_path is 104 bytes on macOS (103 usable plus the terminator) and 108 on Linux. */
export const MAX_SOCKET_PATH_BYTES = 103;
const DEFAULT_EXIT_LINGER_MS = 30_000;
/** Default wait between SIGTERM and SIGKILL when terminating the child. */
export const DEFAULT_KILL_GRACE_MS = 5_000;
/** Default time with no client attached before the supervisor stops itself. */
export const DEFAULT_IDLE_TIMEOUT_MS = 30 * 60_000;
/** Upper bound on waiting for clients to drain after the final exit frame on a non-lingering shutdown. */
const CLIENT_DRAIN_MS = 250;
/** After SIGKILL, how long to wait for the child's stdio to close before finishing regardless. */
export const POST_KILL_DEADLINE_MS = 2_000;
/** Largest delay setTimeout honours; larger values fire immediately. */
export const MAX_TIMER_MS = 2 ** 31 - 1;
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
  /** Wait between SIGTERM and SIGKILL when stopping the child (default DEFAULT_KILL_GRACE_MS). */
  killGraceMs?: number;
  /**
   * Stops the supervisor after this long with no client attached and no input.
   * Defaults to DEFAULT_IDLE_TIMEOUT_MS; 0 disables.
   */
  idleTimeoutMs?: number;
  /** Opaque caller-supplied key (for example a session id) recorded in status.json so the caller can recognise this supervisor after a restart. */
  label?: string;
  /** Attach token to require instead of a generated one, for a launcher that must hold it before the supervisor is up. Must be unguessable. */
  token?: string;
}

/** Bytes of randomness in the per-launch attach token. */
const TOKEN_BYTES = 32;
/** A caller-supplied token must be hex and at least this many characters (128 bits). */
export const MIN_TOKEN_HEX_CHARS = 32;
const HEX_PATTERN = /^[0-9a-f]+$/i;

/** The identity record written to status.json at startup. */
export interface SupervisorStatus {
  supervisorPid: number;
  /** `ps lstart` text of the supervisor process; absent only if it could not be read. */
  supervisorStartTime?: string;
  childPid?: number;
  childStartTime?: string;
  socketPath: string;
  /** Random per-launch secret a client must present to attach. The file is mode 0600. */
  token: string;
  label?: string;
  executable: string;
  args: string[];
  cwd: string;
}

function tokenMatches(expected: string, given: string | undefined): boolean {
  if (given === undefined) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Write a small JSON record so readers never observe it partially written:
 * the content goes to a temporary sibling that is then renamed over the target.
 */
function writeRecordAtomically(path: string, value: unknown): void {
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(value), { mode: FILE_MODE });
  renameSync(temporary, path);
}

function checkDuration(name: string, value: number | undefined): void {
  if (value === undefined) return;
  if (!Number.isFinite(value) || value < 0 || value > MAX_TIMER_MS) {
    throw new Error(`${name} must be between 0 and ${MAX_TIMER_MS} milliseconds; got ${value}.`);
  }
}

/**
 * Signals the child's whole process group (the child is spawned as a group
 * leader), so grandchildren holding its stdio are terminated with it.  Falls
 * back to the child alone if the group cannot be signalled.
 */
function signalChild(child: ChildProcess | undefined, signal: NodeJS.Signals): void {
  if (!child || child.pid === undefined) return;
  try { process.kill(-child.pid, signal); return; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') return; }
  try { child.kill(signal); } catch { /* already gone */ }
}

export interface SupervisorReady { type: 'ready'; pid: number; childPid: number | undefined; socketPath: string; token: string; }

class OutputLog {
  private readonly fd: number;
  size: number;
  /** Start offsets of every record, ascending; the valid replay positions besides `size`. */
  private readonly boundaries: number[] = [];
  constructor(path: string) {
    this.fd = openSync(path, 'a+', FILE_MODE);
    try {
      this.size = this.recoverBoundaries(fstatSync(this.fd).size);
    } catch (error) {
      closeSync(this.fd);
      throw error;
    }
  }
  /** Indexes whole records and truncates a torn trailing record; returns the valid size. */
  private recoverBoundaries(fileSize: number): number {
    const header = Buffer.alloc(LOG_RECORD_HEADER_BYTES);
    let position = 0;
    while (position + LOG_RECORD_HEADER_BYTES <= fileSize) {
      readSync(this.fd, header, 0, LOG_RECORD_HEADER_BYTES, position);
      const end = position + LOG_RECORD_HEADER_BYTES + header.readUInt32BE(1);
      if (end > fileSize) break;
      this.boundaries.push(position);
      position = end;
    }
    if (position < fileSize) ftruncateSync(this.fd, position);
    return position;
  }
  isBoundary(offset: number): boolean {
    if (offset === this.size) return true;
    let low = 0;
    let high = this.boundaries.length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const value = this.boundaries[mid]!;
      if (value === offset) return true;
      if (value < offset) low = mid + 1; else high = mid - 1;
    }
    return false;
  }
  append(stream: OutputStream, data: Buffer): number {
    const offset = this.size;
    const record = encodeLogRecord(stream, data);
    let written = 0;
    while (written < record.length) written += writeSync(this.fd, record, written, record.length - written);
    this.boundaries.push(offset);
    this.size += record.length;
    return offset;
  }
  read(offset: number, length: number): Buffer {
    const buffer = Buffer.alloc(length);
    const count = readSync(this.fd, buffer, 0, length, offset);
    return buffer.subarray(0, count);
  }
  close(): void { try { closeSync(this.fd); } catch { /* already closed */ } }
}

/**
 * Takes an exclusive pidfile lock in `directory`.  A lock whose owner is dead is
 * stale and is replaced (together with its leftover socket); a live owner is refused.
 */
function acquireLock(directory: string, socketPath: string): () => void {
  const lockPath = join(directory, LOCK_FILE);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(lockPath, String(process.pid), { flag: 'wx', mode: FILE_MODE });
      return () => { try { if (readFileSync(lockPath, 'utf8') === String(process.pid)) rmSync(lockPath, { force: true }); } catch { /* already gone */ } };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const owner = Number.parseInt(readFileSync(lockPath, 'utf8'), 10);
      if (Number.isInteger(owner) && owner > 0 && processAlive(owner)) {
        throw new Error(`Another supervisor (pid ${owner}) already owns ${directory}.`);
      }
      rmSync(lockPath, { force: true });
      rmSync(socketPath, { force: true });
    }
  }
  throw new Error(`Could not take the supervisor lock in ${directory}.`);
}

export async function runRunnerSupervisor(config: RunnerSupervisorConfig): Promise<{ ready: SupervisorReady; finished: Promise<void> }> {
  const socketPath = config.socketPath ?? join(config.directory, SOCKET_FILE);
  if (Buffer.byteLength(socketPath) > MAX_SOCKET_PATH_BYTES) {
    throw new Error(`Socket path is ${Buffer.byteLength(socketPath)} bytes; unix sockets allow at most ${MAX_SOCKET_PATH_BYTES}: ${socketPath}`);
  }
  if (config.token !== undefined && (config.token.length < MIN_TOKEN_HEX_CHARS || !HEX_PATTERN.test(config.token))) {
    throw new Error(`token must be at least ${MIN_TOKEN_HEX_CHARS} hexadecimal characters.`);
  }
  checkDuration('exitLingerMs', config.exitLingerMs);
  checkDuration('killGraceMs', config.killGraceMs);
  checkDuration('idleTimeoutMs', config.idleTimeoutMs);
  mkdirSync(config.directory, { recursive: true, mode: DIRECTORY_MODE });
  chmodSync(config.directory, DIRECTORY_MODE);
  const releaseLock = acquireLock(config.directory, socketPath);
  // A reused directory still holds the previous run's records.  They are removed
  // under the lock, before binding, so discovery never pairs them with this live
  // supervisor.  output.log is kept: it is reopened and appended to, and offsets continue.
  rmSync(join(config.directory, STATUS_FILE), { force: true });
  rmSync(join(config.directory, EXIT_FILE), { force: true });
  const token = config.token ?? randomBytes(TOKEN_BYTES).toString('hex');
  let log: OutputLog | undefined;
  let child: ChildProcess | undefined;
  try {
    log = new OutputLog(join(config.directory, OUTPUT_LOG_FILE));
    return await startSupervisor(config, socketPath, token, log, releaseLock, (spawned) => { child = spawned; });
  } catch (error) {
    signalChild(child, 'SIGKILL');
    log?.close();
    rmSync(socketPath, { force: true });
    releaseLock();
    throw error;
  }
}

async function startSupervisor(
  config: RunnerSupervisorConfig, socketPath: string, token: string, log: OutputLog, releaseLock: () => void,
  onSpawn: (child: ChildProcess) => void,
): Promise<{ ready: SupervisorReady; finished: Promise<void> }> {
  let child: ChildProcess | undefined;
  const clients = new Set<Socket>();
  let exit: (ExitInfo & { endOffset: number; reason: ExitReason }) | undefined;
  let terminationReason: ExitReason | undefined;
  let killTimer: NodeJS.Timeout | undefined;
  let hardDeadlineTimer: NodeJS.Timeout | undefined;
  let childExitInfo: ExitInfo | undefined;
  let shuttingDown = false;
  const connections = new Set<Socket>();
  let idleTimer: NodeJS.Timeout | undefined;
  const idleTimeoutMs = config.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  let lingerTimer: NodeJS.Timeout | undefined;
  let resolveFinished!: () => void;
  const finished = new Promise<void>((resolve) => { resolveFinished = resolve; });

  const send = (socket: Socket, frame: SupervisorFrame): void => {
    if (!socket.destroyed && !socket.writableEnded) socket.write(encodeFrame(frame));
  };
  const exitFrame = (): SupervisorFrame => ({ type: 'exit', ...exit! });

  const capture = (stream: OutputStream) => (chunk: Buffer): void => {
    for (let at = 0; at < chunk.length; at += MAX_RECORD_DATA_BYTES) {
      const data = chunk.subarray(at, at + MAX_RECORD_DATA_BYTES);
      const offset = log.append(stream, data);
      for (const client of clients) send(client, { type: 'output', stream, offset, data });
    }
  };

  const shutdown = (): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (hardDeadlineTimer) clearTimeout(hardDeadlineTimer);
    if (lingerTimer) clearTimeout(lingerTimer);
    if (killTimer) clearTimeout(killTimer);
    if (idleTimer) clearTimeout(idleTimer);
    const sockets = [...clients];
    for (const client of sockets) client.end();
    const finalize = (): void => {
      for (const connection of connections) connection.destroy();
      const steps: Array<() => void> = [() => { server.close(); }, () => log.close(), () => rmSync(socketPath, { force: true }), releaseLock];
      for (const step of steps) { try { step(); } catch { /* shutdown must reach resolveFinished */ } }
      resolveFinished();
    };
    // end() flushes the exit frame; give clients a moment to read it before closing.
    if (sockets.length === 0) finalize(); else setTimeout(finalize, CLIENT_DRAIN_MS);
  };
  const finish = (info: ExitInfo): void => {
    if (exit) return;
    if (killTimer) clearTimeout(killTimer);
    if (hardDeadlineTimer) clearTimeout(hardDeadlineTimer);
    if (idleTimer) clearTimeout(idleTimer);
    child?.stdout?.destroy();
    child?.stderr?.destroy();
    const reason = terminationReason ?? 'child-exit';
    exit = { ...info, endOffset: log.size, reason };
    try { writeRecordAtomically(join(config.directory, EXIT_FILE), exit); } catch { /* the exit frame below still reports it */ }
    for (const client of clients) send(client, exitFrame());
    // A requested termination has nothing left to collect; only a spontaneous exit lingers.
    if (reason === 'child-exit') lingerTimer = setTimeout(shutdown, config.exitLingerMs ?? DEFAULT_EXIT_LINGER_MS);
    else shutdown();
  };
  // SIGTERM now, SIGKILL if the child is still alive after the grace period.
  const terminate = (reason: ExitReason): void => {
    if (exit) { if (reason === 'stop') shutdown(); return; }
    if (terminationReason) return;
    terminationReason = reason;
    if (idleTimer) clearTimeout(idleTimer);
    signalChild(child, 'SIGTERM');
    killTimer = setTimeout(() => {
      signalChild(child, 'SIGKILL');
      // A descendant that escaped the process group can hold the stdio open forever; stop waiting for 'close'.
      hardDeadlineTimer = setTimeout(() => finish(childExitInfo ?? { code: null, signal: 'SIGKILL' }), POST_KILL_DEADLINE_MS);
    }, config.killGraceMs ?? DEFAULT_KILL_GRACE_MS);
  };
  // The idle clock runs only while no client is attached; attach and input restart it.
  const restartIdleClock = (): void => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = undefined;
    if (idleTimeoutMs <= 0 || exit || terminationReason || clients.size > 0) return;
    idleTimer = setTimeout(() => terminate('idle-timeout'), idleTimeoutMs);
  };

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
    if (shuttingDown) { socket.destroy(); return; }
    connections.add(socket);
    socket.on('close', () => connections.delete(socket));
    const decoder = new FrameDecoder();
    let attached = false;
    let failed = false;
    socket.on('data', (chunk) => {
      if (failed) return;
      if (shuttingDown) { socket.destroy(); return; }
      try {
        for (const frame of decoder.push(chunk)) {
          if (frame.type === 'attach') {
            if (attached) throw new ProtocolError('Already attached.');
            if (!tokenMatches(token, frame.token)) throw new ProtocolError('Invalid attach token.');
            if (frame.ackedOffset > log.size) throw new ProtocolError('Acknowledged offset is beyond the log.');
            if (!log.isBoundary(frame.ackedOffset)) throw new ProtocolError('Acknowledged offset is not a record boundary.');
            attached = true;
            // One client at a time: a new attach supersedes any previous one, which
            // may be the dead daemon's half-open connection.
            for (const previous of clients) { clients.delete(previous); previous.destroy(); }
            send(socket, { type: 'attached', startOffset: frame.ackedOffset, endOffset: log.size, childPid: child?.pid });
            replay(socket, frame.ackedOffset);
            clients.add(socket);
            restartIdleClock();
            if (exit) send(socket, exitFrame());
          } else if (!attached) {
            throw new ProtocolError('Attach must be the first frame.');
          } else if (frame.type === 'input') {
            restartIdleClock();
            if (!exit) child?.stdin?.write(frame.data);
          } else if (frame.type === 'ack') {
            // Retention is not implemented; acks carry no supervisor-side effect yet.
          } else if (frame.type === 'stop') {
            terminate('stop');
          } else {
            throw new ProtocolError('Unexpected frame from client.');
          }
        }
      } catch (error) {
        failed = true;
        send(socket, { type: 'error', message: error instanceof Error ? error.message : String(error) });
        socket.end();
      }
    });
    socket.on('close', () => { if (clients.delete(socket)) restartIdleClock(); });
    socket.on('error', () => { /* a vanished client must never affect the child */ });
  });

  // Listen before spawning so a bind failure cannot orphan a child.
  rmSync(socketPath, { force: true });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(socketPath, resolve); });
  chmodSync(socketPath, SOCKET_MODE);

  child = spawn(config.executable, config.args, {
    cwd: config.cwd,
    env: config.environment ?? (process.env as Record<string, string>),
    stdio: ['pipe', 'pipe', 'pipe'],
    // Own process group, so termination reaches grandchildren; not unref'd, so the supervisor still owns the child's lifetime.
    detached: true,
  });
  onSpawn(child);
  child.stdout!.on('data', capture('stdout'));
  child.stderr!.on('data', capture('stderr'));
  child.stdin!.on('error', () => { /* child closed stdin; its exit is reported separately */ });
  child.on('error', (error) => { capture('stderr')(Buffer.from(`spawn failed: ${error.message}\n`)); finish({ code: null, signal: null }); });
  child.on('exit', (code, signal) => { childExitInfo = { code, signal }; });
  // 'close' fires after the stdio streams drain, so the exit offset covers all output.
  child.on('close', (code, signal) => finish({ code, signal }));

  restartIdleClock();
  const ready: SupervisorReady = { type: 'ready', pid: process.pid, childPid: child.pid, socketPath, token };
  const [supervisorStartTime, childStartTime] = await Promise.all([processStartTime(process.pid), child.pid === undefined ? undefined : processStartTime(child.pid)]);
  const status: SupervisorStatus = {
    supervisorPid: process.pid,
    ...(supervisorStartTime === undefined ? {} : { supervisorStartTime }),
    ...(child.pid === undefined ? {} : { childPid: child.pid }),
    ...(childStartTime === undefined ? {} : { childStartTime }),
    socketPath, token,
    ...(config.label === undefined ? {} : { label: config.label }),
    executable: config.executable, args: config.args, cwd: config.cwd,
  };
  writeRecordAtomically(join(config.directory, STATUS_FILE), status);
  return { ready, finished };
}
