/**
 * Generic per-session runner supervisor.  Holds one stdio child, appends all of
 * its output to an on-disk log, and serves a unix socket where a client attaches,
 * receives a replay from its last acknowledged offset followed by live output,
 * writes child stdin, and learns of the child's exit.  It never interprets the
 * bytes it carries; provider knowledge belongs to the client side.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type Server, type Socket } from 'node:net';
import { join } from 'node:path';
import {
  FrameDecoder, MAX_RECORD_DATA_BYTES, ProtocolError, encodeFrame, nextOffset, parseLogRecords,
  type ExitInfo, type ExitReason, type OutputStream, type SupervisorFrame,
} from './protocol.js';
import { OutputLog, checkRetention, type OutputLogIo } from './output-log.js';
import { processAlive, processStartTime } from './process-identity.js';

/** Legacy single-file log name; a file with this name is migrated to the first segment on startup. */
export { LEGACY_OUTPUT_LOG_FILE as OUTPUT_LOG_FILE } from './output-log.js';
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
/** On shutdown, how long a client that is still replaying may take to finish its replay and receive the exit frame. */
export const REPLAY_SHUTDOWN_DEADLINE_MS = 10_000;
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
  /** Size at which the output log rolls to a new segment file (default DEFAULT_SEGMENT_BYTES). */
  segmentBytes?: number;
  /** Total log size above which acknowledged segments are deleted (default DEFAULT_MAX_LOG_BYTES). */
  maxLogBytes?: number;
  /** Total log size above which the oldest segments are deleted even if unacknowledged (default DEFAULT_HARD_MAX_LOG_BYTES). */
  hardMaxLogBytes?: number;
  /** Replaces the log's filesystem calls; a seam for simulating disk failures in tests. */
  logIo?: OutputLogIo;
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
  checkRetention(config);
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
    log = new OutputLog(config.directory, config, config.logIo);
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
  let finalized = false;
  let replayDeadlineTimer: NodeJS.Timeout | undefined;
  const connections = new Set<Socket>();
  const replaying = new Set<Socket>();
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
      let offset: number;
      try {
        offset = log.append(stream, data);
      } catch {
        // The output can no longer be kept; stop the child as a stop request would and record why.
        terminate('log-failure');
        return;
      }
      for (const client of clients) if (!replaying.has(client)) send(client, { type: 'output', stream, offset, data });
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
    // A replaying client is left to finish its replay and receive the exit frame; see replay().
    for (const client of sockets) if (!replaying.has(client)) client.end();
    if (replaying.size > 0) replayDeadlineTimer = setTimeout(finalize, REPLAY_SHUTDOWN_DEADLINE_MS);
    // end() flushes the exit frame; give clients a moment to read it before closing.
    else if (sockets.length === 0) finalize(); else setTimeout(finalize, CLIENT_DRAIN_MS);
  };
  const finalize = (): void => {
    if (finalized) return;
    finalized = true;
    if (replayDeadlineTimer) clearTimeout(replayDeadlineTimer);
    for (const connection of connections) connection.destroy();
    const steps: Array<() => void> = [() => { server.close(); }, () => log.close(), () => rmSync(socketPath, { force: true }), releaseLock];
    for (const step of steps) { try { step(); } catch { /* shutdown must reach resolveFinished */ } }
    resolveFinished();
  };
  // Called whenever a replay stops; once the last one is done during shutdown the drain wait begins.
  const replayStopped = (): void => {
    if (shuttingDown && replaying.size === 0 && !finalized) setTimeout(finalize, CLIENT_DRAIN_MS);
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
    for (const client of clients) if (!replaying.has(client)) send(client, exitFrame());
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

  // Replays [from, log.size) in bounded chunks, pausing while the socket's write
  // queue is full.  The socket joins the live set only once the replay has caught
  // up to log.size, in the same synchronous step, so no record is skipped or
  // duplicated: output appended meanwhile is read from the log by the replay.
  // The log pin keeps soft-cap trimming away from the unread range; if the hard
  // cap deletes it anyway, the replay is aborted.
  const replay = (socket: Socket, from: number, markFailed: () => void): void => {
    const removed = (): void => end(new ProtocolError('Replay position was removed by log retention.'));
    const pin = log.pinReplay(from, removed);
    replaying.add(socket);
    let ended = false;
    const end = (error?: unknown): void => {
      if (ended) return;
      ended = true;
      pin.release();
      replaying.delete(socket);
      if (error !== undefined) {
        markFailed();
        send(socket, { type: 'error', message: error instanceof Error ? error.message : String(error) });
        socket.end();
      }
      replayStopped();
    };
    socket.once('close', () => end());
    const pump = (): void => {
      try {
        while (!ended && pin.offset < log.size) {
          if (socket.destroyed || socket.writableEnded) { end(); return; }
          if (pin.offset < log.earliestOffset) throw new ProtocolError('Replay position was removed by log retention.');
          const bytes = log.read(pin.offset, REPLAY_READ_BYTES);
          const records = parseLogRecords(bytes, pin.offset);
          if (records.length === 0) throw new ProtocolError('Replay offset is not a record boundary.');
          let flushed = true;
          for (const record of records) {
            flushed = socket.write(encodeFrame({ type: 'output', ...record }));
            pin.offset = nextOffset(record.offset, record.data.length);
          }
          if (!flushed) { socket.once('drain', pump); return; }
        }
        if (ended) return;
        ended = true;
        pin.release();
        if (socket.destroyed || socket.writableEnded) { replaying.delete(socket); replayStopped(); return; }
        if (exit) send(socket, exitFrame());
        if (shuttingDown) {
          // Stay counted as replaying until the exit frame is flushed, so shutdown does not cut it off.
          socket.end();
          socket.once('finish', () => { replaying.delete(socket); replayStopped(); });
          return;
        }
        replaying.delete(socket);
        restartIdleClock();
      } catch (error) { end(error); }
    };
    pump();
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
      if (shuttingDown) { if (!replaying.has(socket)) socket.destroy(); return; }
      try {
        for (const frame of decoder.push(chunk)) {
          if (frame.type === 'attach') {
            if (attached) throw new ProtocolError('Already attached.');
            if (!tokenMatches(token, frame.token)) throw new ProtocolError('Invalid attach token.');
            if (frame.ackedOffset > log.size) throw new ProtocolError('Acknowledged offset is beyond the log.');
            if (frame.ackedOffset < log.earliestOffset) {
              failed = true;
              send(socket, { type: 'retention-gap', requestedOffset: frame.ackedOffset, earliestOffset: log.earliestOffset, endOffset: log.size });
              socket.end();
              return;
            }
            if (!log.isBoundary(frame.ackedOffset)) throw new ProtocolError('Acknowledged offset is not a record boundary.');
            attached = true;
            log.setAcknowledged(frame.ackedOffset);
            // One client at a time: a new attach supersedes any previous one, which
            // may be the dead daemon's half-open connection.
            for (const previous of clients) { clients.delete(previous); previous.destroy(); }
            send(socket, { type: 'attached', startOffset: frame.ackedOffset, endOffset: log.size, childPid: child?.pid });
            clients.add(socket);
            restartIdleClock();
            replay(socket, frame.ackedOffset, () => { failed = true; });
          } else if (!attached) {
            throw new ProtocolError('Attach must be the first frame.');
          } else if (frame.type === 'input') {
            restartIdleClock();
            if (!exit) child?.stdin?.write(frame.data);
          } else if (frame.type === 'ack') {
            // An ack below the earliest retained offset names data already gone and changes nothing.
            if (frame.offset > log.size) throw new ProtocolError('Acknowledged offset is beyond the log.');
            if (frame.offset >= log.earliestOffset) {
              if (!log.isBoundary(frame.offset)) throw new ProtocolError('Acknowledged offset is not a record boundary.');
              log.acknowledge(frame.offset);
            }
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
