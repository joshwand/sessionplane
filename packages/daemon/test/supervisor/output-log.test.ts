import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync, writeSync as writeSyncReal } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OutputLog, checkRetention, LEGACY_OUTPUT_LOG_FILE } from '../../src/supervisor/output-log.js';
import { encodeLogRecord } from '../../src/supervisor/protocol.js';

const dirs: string[] = [];
const fresh = (): string => { const d = mkdtempSync(join(tmpdir(), 'outlog-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('checkRetention', () => {
  it('accepts defaults and consistent limits', () => {
    expect(() => checkRetention({})).not.toThrow();
    expect(() => checkRetention({ segmentBytes: 10, maxLogBytes: 10, hardMaxLogBytes: 20 })).not.toThrow();
  });

  it('rejects non-positive and non-integer sizes', () => {
    for (const bad of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 2]) {
      for (const key of ['segmentBytes', 'maxLogBytes', 'hardMaxLogBytes'] as const) {
        expect(() => checkRetention({ [key]: bad })).toThrow(/positive integer/);
      }
    }
  });

  it('rejects a hard cap below the soft cap', () => {
    expect(() => checkRetention({ segmentBytes: 1, maxLogBytes: 100, hardMaxLogBytes: 99 })).toThrow(/hardMaxLogBytes/);
  });

  it('rejects a segment size above the soft cap', () => {
    expect(() => checkRetention({ segmentBytes: 101, maxLogBytes: 100, hardMaxLogBytes: 200 })).toThrow(/segmentBytes/);
    expect(() => new OutputLog(fresh(), { segmentBytes: 101, maxLogBytes: 100, hardMaxLogBytes: 200 })).toThrow(/segmentBytes/);
  });
});

describe('OutputLog', () => {
  it('truncates a partially written record when the write fails, leaving the log intact', () => {
    const dir = fresh();
    let calls = 0;
    const io = {
      write: (fd: number, buffer: Buffer, offset: number, length: number): number => {
        calls++;
        if (calls === 2) {
          // First half of the failing record reaches the file, then the device errors out.
          const half = Math.floor(length / 2);
          writeSyncReal(fd, buffer, offset, half);
          throw new Error('ENOSPC');
        }
        return writeSyncReal(fd, buffer, offset, length);
      },
    };
    const log = new OutputLog(dir, {}, io);
    const first = log.append('stdout', Buffer.from('first'));
    const sizeAfterFirst = log.size;
    expect(() => log.append('stdout', Buffer.from('second-record'))).toThrow('ENOSPC');
    expect(log.size).toBe(sizeAfterFirst);
    expect(statSync(join(dir, readdirSync(dir)[0]!)).size).toBe(sizeAfterFirst);
    const next = log.append('stdout', Buffer.from('third'));
    expect(next).toBe(sizeAfterFirst);
    expect(first).toBe(0);
    log.close();
    const reopened = new OutputLog(dir);
    expect(reopened.size).toBe(sizeAfterFirst + 5 + 5);
    reopened.close();
  });

  it('refuses to start when both a legacy output.log and segment files exist', () => {
    const dir = fresh();
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, LEGACY_OUTPUT_LOG_FILE), encodeLogRecord('stdout', Buffer.from('old')));
    writeFileSync(join(dir, 'output-0000000000000000.seg'), encodeLogRecord('stdout', Buffer.from('new')));
    expect(() => new OutputLog(dir)).toThrow(/legacy/);
  });

  it('keeps a pinned range against the soft cap but not against the hard cap', () => {
    const dir = fresh();
    const log = new OutputLog(dir, { segmentBytes: 20, maxLogBytes: 20, hardMaxLogBytes: 100 });
    const pin = log.pinReplay(0);
    for (let i = 0; i < 6; i++) log.append('stdout', Buffer.from('0123456789'));
    log.acknowledge(log.size);
    expect(log.earliestOffset).toBe(0);
    pin.offset = 30;
    log.acknowledge(log.size);
    expect(log.earliestOffset).toBeGreaterThan(0);
    expect(log.earliestOffset).toBeLessThanOrEqual(30);
    pin.release();
    expect(log.totalBytes).toBeLessThanOrEqual(20 + 15);
    const hard = new OutputLog(fresh(), { segmentBytes: 20, maxLogBytes: 20, hardMaxLogBytes: 40 });
    hard.pinReplay(0);
    for (let i = 0; i < 6; i++) hard.append('stdout', Buffer.from('0123456789'));
    expect(hard.earliestOffset).toBeGreaterThan(0);
    log.close();
    hard.close();
  });

  it('applies the hard cap when the log is opened', () => {
    const dir = fresh();
    const seeded = new OutputLog(dir, { segmentBytes: 20, maxLogBytes: 1000, hardMaxLogBytes: 1000 });
    for (let i = 0; i < 6; i++) seeded.append('stdout', Buffer.from('0123456789'));
    seeded.close();
    const reopened = new OutputLog(dir, { segmentBytes: 20, maxLogBytes: 40, hardMaxLogBytes: 40 });
    expect(reopened.earliestOffset).toBeGreaterThan(0);
    expect(reopened.totalBytes).toBeLessThanOrEqual(40 + 15);
    reopened.close();
  });

  it('notifies a pin whose unread range the hard cap deleted', () => {
    const log = new OutputLog(fresh(), { segmentBytes: 20, maxLogBytes: 20, hardMaxLogBytes: 40 });
    let removed = 0;
    log.pinReplay(0, () => { removed++; });
    for (let i = 0; i < 6; i++) log.append('stdout', Buffer.from('0123456789'));
    expect(removed).toBeGreaterThan(0);
    log.close();
  });

  it('does nothing when a pin is released after the log is closed', () => {
    const dir = fresh();
    const log = new OutputLog(dir, { segmentBytes: 20, maxLogBytes: 20, hardMaxLogBytes: 1000 });
    const pin = log.pinReplay(0);
    for (let i = 0; i < 6; i++) log.append('stdout', Buffer.from('0123456789'));
    log.acknowledge(log.size);
    const before = readdirSync(dir);
    log.close();
    pin.offset = log.size;
    pin.release();
    expect(readdirSync(dir)).toEqual(before);
  });

  it('refuses further appends when the partial record cannot be truncated after a write failure', () => {
    const io = {
      write: (): number => { throw new Error('EIO write'); },
      truncate: (): void => { throw new Error('EIO truncate'); },
    };
    const log = new OutputLog(fresh(), {}, io);
    expect(() => log.append('stdout', Buffer.from('a'))).toThrow(/EIO write.*could not be removed.*EIO truncate/);
    expect(() => log.append('stdout', Buffer.from('b'))).toThrow(/unusable after an earlier failure.*EIO write/);
    log.close();
  });
});
