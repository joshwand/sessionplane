/**
 * Wire protocol between a runner supervisor and its attached client, and the
 * on-disk record layout of the supervisor's output log.  This is the single
 * definition of both; neither side parses anything inside the payload bytes.
 *
 * Socket frame: [u32be length][u8 type][payload], where length counts the type
 * byte plus the payload.  Control payloads are JSON; data payloads are raw.
 *
 * Log record: [u8 stream][u32be length][data].  An offset is the byte position
 * of a record start in the log, so the offset after a record is
 * `offset + LOG_RECORD_HEADER_BYTES + data.length`.  Offsets only ever land on
 * record boundaries.  Offsets are absolute positions in the logical stream: the
 * log is stored as segment files (see output-log.ts) and old segments are
 * deleted, but the offset of a surviving byte never changes.
 */

export const OUTPUT_STREAM = { stdout: 1, stderr: 2 } as const;
export type OutputStream = keyof typeof OUTPUT_STREAM;

export const LOG_RECORD_HEADER_BYTES = 5;
export const FRAME_HEADER_BYTES = 4;
/** Largest single frame either side accepts. */
export const MAX_FRAME_BYTES = 4 * 1024 * 1024;
/** Child output is split into records no larger than this. */
export const MAX_RECORD_DATA_BYTES = 64 * 1024;

export const FRAME_TYPE = {
  // client to supervisor
  attach: 1,
  input: 2,
  ack: 3,
  stop: 4,
  // supervisor to client
  attached: 16,
  output: 17,
  exit: 18,
  error: 19,
  retentionGap: 20,
} as const;

export interface ExitInfo { code: number | null; signal: string | null; }

/** Why the supervisor's child stopped: it exited by itself, a client sent stop, or the idle timeout fired. */
export const EXIT_REASONS = ['child-exit', 'stop', 'idle-timeout', 'log-failure'] as const;
export type ExitReason = (typeof EXIT_REASONS)[number];

export type ClientFrame =
  /** `token` is the supervisor's per-launch token from its status record; a supervisor rejects an attach without the right one. */
  | { type: 'attach'; ackedOffset: number; token?: string }
  | { type: 'input'; data: Buffer }
  | { type: 'ack'; offset: number }
  /** Terminates the child (SIGTERM, then SIGKILL after a grace period) and ends the supervisor. */
  | { type: 'stop' };

export type SupervisorFrame =
  /** `startOffset` is where replay begins; `endOffset` the log size at attach. */
  | { type: 'attached'; startOffset: number; endOffset: number; childPid: number | undefined }
  | { type: 'output'; stream: OutputStream; offset: number; data: Buffer }
  /** `endOffset` is the final log size; the child can produce nothing further. */
  | { type: 'exit'; code: number | null; signal: string | null; endOffset: number; reason: ExitReason }
  | { type: 'error'; message: string }
  /**
   * Reply to an attach whose `ackedOffset` is below the earliest retained offset.  No replay
   * follows and the supervisor closes the connection.  The client may re-attach with
   * `ackedOffset = earliestOffset` to accept the loss of everything before it.
   */
  | { type: 'retention-gap'; requestedOffset: number; earliestOffset: number; endOffset: number };

export type Frame = ClientFrame | SupervisorFrame;

export class ProtocolError extends Error {}

export function nextOffset(offset: number, dataLength: number): number {
  return offset + LOG_RECORD_HEADER_BYTES + dataLength;
}

export function encodeFrame(frame: Frame): Buffer {
  const [code, payload] = encodePayload(frame);
  const header = Buffer.alloc(FRAME_HEADER_BYTES + 1);
  header.writeUInt32BE(1 + payload.length, 0);
  header.writeUInt8(code, FRAME_HEADER_BYTES);
  return Buffer.concat([header, payload]);
}

function json(value: unknown): Buffer { return Buffer.from(JSON.stringify(value), 'utf8'); }

function encodePayload(frame: Frame): [number, Buffer] {
  switch (frame.type) {
    case 'attach': return [FRAME_TYPE.attach, json({ ackedOffset: frame.ackedOffset, ...(frame.token === undefined ? {} : { token: frame.token }) })];
    case 'input': return [FRAME_TYPE.input, frame.data];
    case 'ack': return [FRAME_TYPE.ack, json({ offset: frame.offset })];
    case 'stop': return [FRAME_TYPE.stop, Buffer.alloc(0)];
    case 'attached': return [FRAME_TYPE.attached, json({ startOffset: frame.startOffset, endOffset: frame.endOffset, childPid: frame.childPid })];
    case 'output': {
      const meta = Buffer.alloc(9);
      meta.writeUInt8(OUTPUT_STREAM[frame.stream], 0);
      meta.writeDoubleBE(frame.offset, 1);
      return [FRAME_TYPE.output, Buffer.concat([meta, frame.data])];
    }
    case 'exit': return [FRAME_TYPE.exit, json({ code: frame.code, signal: frame.signal, endOffset: frame.endOffset, reason: frame.reason })];
    case 'error': return [FRAME_TYPE.error, json({ message: frame.message })];
    case 'retention-gap': return [FRAME_TYPE.retentionGap, json({ requestedOffset: frame.requestedOffset, earliestOffset: frame.earliestOffset, endOffset: frame.endOffset })];
  }
}

function parseJson(payload: Buffer): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(payload.toString('utf8'));
    if (typeof value === 'object' && value !== null) return value as Record<string, unknown>;
  } catch { /* falls through */ }
  throw new ProtocolError('Malformed control frame.');
}

function offsetField(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new ProtocolError('Invalid offset.');
  return value;
}

/** A missing reason comes from a supervisor that predates exit reasons and means the child exited by itself; an unrecognised one is rejected. */
function exitReason(value: unknown): ExitReason {
  if (value === undefined) return 'child-exit';
  const reason = EXIT_REASONS.find((r) => r === value);
  if (!reason) throw new ProtocolError('Unknown exit reason.');
  return reason;
}

export function decodeFrame(code: number, payload: Buffer): Frame {
  switch (code) {
    case FRAME_TYPE.attach: {
      const body = parseJson(payload);
      return { type: 'attach', ackedOffset: offsetField(body.ackedOffset), ...(typeof body.token === 'string' ? { token: body.token } : {}) };
    }
    case FRAME_TYPE.input: return { type: 'input', data: payload };
    case FRAME_TYPE.stop: return { type: 'stop' };
    case FRAME_TYPE.ack: return { type: 'ack', offset: offsetField(parseJson(payload).offset) };
    case FRAME_TYPE.attached: {
      const body = parseJson(payload);
      return { type: 'attached', startOffset: offsetField(body.startOffset), endOffset: offsetField(body.endOffset), childPid: typeof body.childPid === 'number' ? body.childPid : undefined };
    }
    case FRAME_TYPE.output: {
      if (payload.length < 9) throw new ProtocolError('Truncated output frame.');
      const stream = (Object.keys(OUTPUT_STREAM) as OutputStream[]).find((name) => OUTPUT_STREAM[name] === payload.readUInt8(0));
      if (!stream) throw new ProtocolError('Unknown output stream.');
      return { type: 'output', stream, offset: offsetField(payload.readDoubleBE(1)), data: payload.subarray(9) };
    }
    case FRAME_TYPE.exit: {
      const body = parseJson(payload);
      return { type: 'exit', code: typeof body.code === 'number' ? body.code : null, signal: typeof body.signal === 'string' ? body.signal : null, endOffset: offsetField(body.endOffset), reason: exitReason(body.reason) };
    }
    case FRAME_TYPE.error: return { type: 'error', message: String(parseJson(payload).message ?? '') };
    case FRAME_TYPE.retentionGap: {
      const body = parseJson(payload);
      return { type: 'retention-gap', requestedOffset: offsetField(body.requestedOffset), earliestOffset: offsetField(body.earliestOffset), endOffset: offsetField(body.endOffset) };
    }
    default: throw new ProtocolError(`Unknown frame type ${code}.`);
  }
}

/** Incremental decoder: feed socket chunks, receive complete frames. */
export class FrameDecoder {
  private pending: Buffer = Buffer.alloc(0);

  push(chunk: Buffer): Frame[] {
    this.pending = this.pending.length === 0 ? chunk : Buffer.concat([this.pending, chunk]);
    const frames: Frame[] = [];
    while (this.pending.length >= FRAME_HEADER_BYTES) {
      const length = this.pending.readUInt32BE(0);
      if (length < 1 || length > MAX_FRAME_BYTES) throw new ProtocolError('Invalid frame length.');
      if (this.pending.length < FRAME_HEADER_BYTES + length) break;
      const body = this.pending.subarray(FRAME_HEADER_BYTES, FRAME_HEADER_BYTES + length);
      frames.push(decodeFrame(body.readUInt8(0), body.subarray(1)));
      this.pending = this.pending.subarray(FRAME_HEADER_BYTES + length);
    }
    return frames;
  }
}

export function encodeLogRecord(stream: OutputStream, data: Buffer): Buffer {
  const header = Buffer.alloc(LOG_RECORD_HEADER_BYTES);
  header.writeUInt8(OUTPUT_STREAM[stream], 0);
  header.writeUInt32BE(data.length, 1);
  return Buffer.concat([header, data]);
}

/** Parses whole records from `bytes`, which must start on a record boundary. */
export function parseLogRecords(bytes: Buffer, startOffset: number): Array<{ stream: OutputStream; offset: number; data: Buffer }> {
  const records: Array<{ stream: OutputStream; offset: number; data: Buffer }> = [];
  let position = 0;
  while (position + LOG_RECORD_HEADER_BYTES <= bytes.length) {
    const length = bytes.readUInt32BE(position + 1);
    if (position + LOG_RECORD_HEADER_BYTES + length > bytes.length) break;
    const stream = (Object.keys(OUTPUT_STREAM) as OutputStream[]).find((name) => OUTPUT_STREAM[name] === bytes.readUInt8(position));
    if (!stream) throw new ProtocolError('Corrupt log record.');
    records.push({ stream, offset: startOffset + position, data: bytes.subarray(position + LOG_RECORD_HEADER_BYTES, position + LOG_RECORD_HEADER_BYTES + length) });
    position += LOG_RECORD_HEADER_BYTES + length;
  }
  return records;
}
