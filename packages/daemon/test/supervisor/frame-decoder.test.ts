import { describe, expect, it } from 'vitest';
import { FRAME_TYPE, FrameDecoder, MAX_FRAME_BYTES, ProtocolError, encodeFrame, type Frame } from '../../src/supervisor/protocol.js';

describe('FrameDecoder', () => {
  const frames = [
    encodeFrame({ type: 'attach', ackedOffset: 7 }),
    encodeFrame({ type: 'input', data: Buffer.from('hello') }),
    encodeFrame({ type: 'ack', offset: 42 }),
  ];

  it('decodes frames fed one byte at a time', () => {
    const decoder = new FrameDecoder();
    const out: Frame[] = [];
    for (const byte of Buffer.concat(frames)) out.push(...decoder.push(Buffer.from([byte])));
    expect(out.map((f) => f.type)).toEqual(['attach', 'input', 'ack']);
    expect(out[0]).toMatchObject({ ackedOffset: 7 });
    expect(out[1]).toMatchObject({ data: Buffer.from('hello') });
  });

  it('decodes several frames delivered in one chunk', () => {
    expect(new FrameDecoder().push(Buffer.concat(frames))).toHaveLength(3);
  });

  it('keeps a split frame pending until complete', () => {
    const decoder = new FrameDecoder();
    const whole = frames[1]!;
    expect(decoder.push(whole.subarray(0, 6))).toEqual([]);
    expect(decoder.push(whole.subarray(6))).toHaveLength(1);
  });

  it('rejects an oversize frame length', () => {
    const header = Buffer.alloc(4);
    header.writeUInt32BE(MAX_FRAME_BYTES + 1, 0);
    expect(() => new FrameDecoder().push(header)).toThrow(ProtocolError);
  });

  it('rejects a zero-length frame', () => {
    expect(() => new FrameDecoder().push(Buffer.alloc(4))).toThrow(ProtocolError);
  });

  it('decodes an exit frame without a reason as child-exit', () => {
    const body = Buffer.from(JSON.stringify({ code: 0, signal: null, endOffset: 5 }));
    const header = Buffer.alloc(5);
    header.writeUInt32BE(1 + body.length, 0);
    header.writeUInt8(FRAME_TYPE.exit, 4);
    expect(new FrameDecoder().push(Buffer.concat([header, body]))).toEqual([{ type: 'exit', code: 0, signal: null, endOffset: 5, reason: 'child-exit' }]);
  });

  it('rejects an exit frame with an unknown reason', () => {
    const body = Buffer.from(JSON.stringify({ code: 0, signal: null, endOffset: 5, reason: 'bogus' }));
    const header = Buffer.alloc(5);
    header.writeUInt32BE(1 + body.length, 0);
    header.writeUInt8(FRAME_TYPE.exit, 4);
    expect(() => new FrameDecoder().push(Buffer.concat([header, body]))).toThrow(ProtocolError);
  });

  it('round-trips a retention-gap frame', () => {
    const frame: Frame = { type: 'retention-gap', requestedOffset: 3, earliestOffset: 120, endOffset: 4096 };
    expect(new FrameDecoder().push(encodeFrame(frame))).toEqual([frame]);
  });

  it('rejects a retention-gap frame with a malformed offset', () => {
    for (const body of [{ requestedOffset: -1, earliestOffset: 1, endOffset: 2 }, { requestedOffset: 0, earliestOffset: 'x', endOffset: 2 }, { requestedOffset: 0, earliestOffset: 1 }]) {
      const json = Buffer.from(JSON.stringify(body));
      const header = Buffer.alloc(5);
      header.writeUInt32BE(1 + json.length, 0);
      header.writeUInt8(FRAME_TYPE.retentionGap, 4);
      expect(() => new FrameDecoder().push(Buffer.concat([header, json]))).toThrow(ProtocolError);
    }
  });
});
