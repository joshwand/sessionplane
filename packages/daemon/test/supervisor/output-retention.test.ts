import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { launchRunnerSupervisor, RunnerSupervisorClient, SupervisorRetentionError, type OutputChunk } from '../../src/supervisor/client.js';
import { FrameDecoder, MAX_RECORD_DATA_BYTES, encodeFrame, encodeLogRecord, type Frame } from '../../src/supervisor/protocol.js';
import { EXIT_FILE, LOCK_FILE, OUTPUT_LOG_FILE } from '../../src/supervisor/runner-supervisor.js';

/** Tiny sizes so a few dozen lines exercise rolling and deletion. */
const SEGMENT_BYTES = 100;
const SOFT_CAP_BYTES = 200;
const HUGE_BYTES = 10_000_000;
const LINE_WIDTH = 20;
const LINE_GAP_MS = 10;
const LINES = 30;
/**
 * Each test starts a real supervisor process, which on a cold machine (empty page
 * cache, first node start after idle) takes seconds; vitest's 5 s default is too
 * tight.  Waits inside a test are bounded separately by WAIT_MS.
 */
const TEST_TIMEOUT_MS = 60_000;
const BUILD_TIMEOUT_MS = 60_000;
const WAIT_MS = 15_000;
const SEEDED_SEGMENTS = 12;
/** The child's 'ready' line plus the three requested lines. */
const CHILD_OUTPUT_RECORDS = 4;
const SEEDED_RECORD_BYTES = MAX_RECORD_DATA_BYTES + 5;
/** The child's 'ready' line as a log record. */
const READY_RECORD_BYTES = 5 + 'ready\n'.length;
/** Three emitted lines, each its own record. */
const EMIT_THREE_BYTES = 3 * (5 + LINE_WIDTH + 1);
/** Records the stalled-replay hard-cap test makes the child add, enough to delete past the replay's read position. */
const BLAST_RECORDS = 10;
/** How long to let a shutdown that should be waiting for a stalled client show that it is not. */
const STOP_SETTLE_MS = 800;
const SEGMENT_FILE = /^output-(\d{16})\.seg$/;

// On "blast N" writes N records' worth of filler in one go, so a test can push the log past a cap on demand.
// On "emit N" prints N fixed-width numbered lines, one write each, spaced apart so each is its own log record.
const CHILD_SOURCE = `
let seq = 0;
process.stdin.on('data', (d) => {
  const blast = /blast (\\d+)/.exec(String(d));
  if (blast) process.stdout.write(Buffer.alloc(Number(blast[1]) * ${MAX_RECORD_DATA_BYTES}, 66));
  const m = /emit (\\d+)/.exec(String(d));
  if (!m) return;
  for (let i = 1; i <= Number(m[1]); i++) setTimeout(() => process.stdout.write(('line-' + (++seq)).padEnd(${LINE_WIDTH}) + '\\n'), i * ${LINE_GAP_MS});
});
process.stdout.write('ready\\n');
setInterval(() => {}, 1000);
`;

let workDir: string;
let supervisorScript: string;
const pids: number[] = [];

beforeAll(async () => {
  workDir = mkdtempSync(join(tmpdir(), 'rsup-ret-'));
  supervisorScript = join(workDir, 'runner-supervisor.mjs');
  await build({ entryPoints: [resolve(process.cwd(), 'src/supervisor/runner-supervisor-main.ts')], bundle: true, platform: 'node', format: 'esm', target: 'node20', outfile: supervisorScript, logLevel: 'silent' });
  writeFileSync(join(workDir, 'child.js'), CHILD_SOURCE);
}, BUILD_TIMEOUT_MS);

afterAll(() => {
  for (const pid of pids) { try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ } }
  rmSync(workDir, { recursive: true, force: true });
});

interface Limits { segmentBytes: number; maxLogBytes: number; hardMaxLogBytes: number; }

async function start(name: string, limits: Limits, seedLegacy?: Buffer, seedSegments = 0) {
  const directory = join(workDir, name);
  mkdirSync(directory, { recursive: true });
  if (seedLegacy) writeFileSync(join(directory, OUTPUT_LOG_FILE), seedLegacy);
  for (let i = 0; i < seedSegments; i++) {
    writeFileSync(join(directory, `output-${String(i * SEEDED_RECORD_BYTES).padStart(16, '0')}.seg`), encodeLogRecord('stdout', Buffer.alloc(MAX_RECORD_DATA_BYTES, 65 + i)));
  }
  const ready = await launchRunnerSupervisor({
    supervisorScript,
    config: { directory, executable: process.execPath, args: [join(workDir, 'child.js')], cwd: workDir, exitLingerMs: 5_000, killGraceMs: 300, idleTimeoutMs: 0, ...limits },
  });
  pids.push(ready.pid, ...(ready.childPid ? [ready.childPid] : []));
  return { directory, ready };
}

function collector() {
  const chunks: OutputChunk[] = [];
  return {
    chunks,
    handlers: { output: (c: OutputChunk) => { chunks.push(c); } },
    lines: () => Buffer.concat(chunks.map((c) => c.data)).toString().split('\n').map((l) => l.trim()).filter((l) => l.startsWith('line-')),
  };
}

async function until(predicate: () => boolean, ms = WAIT_MS): Promise<void> {
  const deadline = Date.now() + ms;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await delay(10);
  }
}

type Started = Awaited<ReturnType<typeof start>>;

async function attach(s: Started, ackedOffset: number, handlers: ReturnType<typeof collector>['handlers'] & { close?: (error?: Error) => void }) {
  return RunnerSupervisorClient.connect({ socketPath: s.ready.socketPath, token: s.ready.token, ackedOffset, handlers });
}

/** Attaches at 0, asks for `count` lines, waits for them, and returns the client with everything it received. */
async function emit(s: Started, count: number, ackedOffset = 0) {
  const seen = collector();
  const client = await attach(s, ackedOffset, seen.handlers);
  const before = seen.lines().length;
  client.write(`emit ${count}\n`);
  await until(() => seen.lines().length >= before + count);
  return { client, seen };
}

function segments(directory: string): Array<{ start: number; size: number }> {
  return readdirSync(directory).flatMap((name) => {
    const match = SEGMENT_FILE.exec(name);
    if (!match) return [];
    try { return [{ start: Number(match[1]), size: statSync(join(directory, name)).size }]; } catch { return []; }
  }).sort((a, b) => a.start - b.start);
}

const linesIn = (chunks: OutputChunk[]): string[] => Buffer.concat(chunks.map((c) => c.data)).toString().split('\n').map((l) => l.trim()).filter((l) => l.startsWith('line-'));
const lastNumber = (line: string): number => Number(line.slice('line-'.length));

describe('output log retention', { timeout: TEST_TIMEOUT_MS }, () => {
  it('rolls into segments named by start offset and replays across them from any offset', async () => {
    const s = await start('roll', { segmentBytes: SEGMENT_BYTES, maxLogBytes: HUGE_BYTES, hardMaxLogBytes: HUGE_BYTES });
    const { client, seen } = await emit(s, LINES);
    client.close();
    const files = segments(s.directory);
    expect(files.length).toBeGreaterThan(3);
    expect(files[0]!.start).toBe(0);
    for (let i = 1; i < files.length; i++) expect(files[i]!.start).toBe(files[i - 1]!.start + files[i - 1]!.size);
    for (const file of files) expect(file.size).toBeLessThanOrEqual(SEGMENT_BYTES);

    const full = collector();
    const fullClient = await attach(s, 0, full.handlers);
    await until(() => full.lines().length === LINES);
    fullClient.close();
    expect(full.chunks.map((c) => c.offset)).toEqual(seen.chunks.map((c) => c.offset));
    // Replay from a mid-log record boundary lying in a later segment.
    // Lines written close together can share a record, so the expected line count comes from the records, not their index.
    const middleIndex = seen.chunks.length - 8;
    const middle = seen.chunks[middleIndex]!;
    const expectedTail = linesIn(seen.chunks.slice(middleIndex));
    const tail = collector();
    const tailClient = await attach(s, middle.offset, tail.handlers);
    await until(() => tail.lines().length === expectedTail.length);
    tailClient.close();
    expect(tail.chunks[0]!.offset).toBe(middle.offset);
    expect(tail.lines()).toEqual(expectedTail);
    expect(tail.lines().at(-1)).toBe(`line-${LINES}`);
  });

  it('keeps unacknowledged data below the hard cap and refuses nothing', async () => {
    const s = await start('unacked', { segmentBytes: SEGMENT_BYTES, maxLogBytes: SOFT_CAP_BYTES, hardMaxLogBytes: HUGE_BYTES });
    const { client } = await emit(s, LINES);
    client.close();
    expect(segments(s.directory)[0]!.start).toBe(0);
    const again = collector();
    const againClient = await attach(s, 0, again.handlers);
    await until(() => again.lines().length === LINES);
    againClient.close();
  });

  it('deletes acknowledged segments over the soft cap, keeps offsets stable, and refuses an older offset with the earliest offset', async () => {
    const s = await start('acked', { segmentBytes: SEGMENT_BYTES, maxLogBytes: SOFT_CAP_BYTES, hardMaxLogBytes: HUGE_BYTES });
    const { client, seen } = await emit(s, LINES);
    client.ack(seen.chunks[seen.chunks.length - 1]!.nextOffset);
    // Trim deletes several files one after another; wait for the whole pass, not its first deletion.
    const totalBytes = (): number => segments(s.directory).reduce((sum, f) => sum + f.size, 0);
    await until(() => segments(s.directory)[0]!.start > 0 && totalBytes() <= SOFT_CAP_BYTES);
    client.close();
    const files = segments(s.directory);
    const earliest = files[0]!.start;
    expect(files.reduce((sum, f) => sum + f.size, 0)).toBeLessThanOrEqual(SOFT_CAP_BYTES);

    const refused = collector();
    const error = await attach(s, 0, refused.handlers).catch((e: unknown) => e);
    expect(refused.chunks).toEqual([]);
    expect(error).toBeInstanceOf(SupervisorRetentionError);
    const gap = error as SupervisorRetentionError;
    expect(gap.earliestOffset).toBe(earliest);
    expect(gap.requestedOffset).toBe(0);
    expect(gap.endOffset).toBe(seen.chunks[seen.chunks.length - 1]!.nextOffset);

    // No partial replay accompanied the refusal; re-attaching from the earliest offset replays the rest at unchanged offsets.
    const retained = seen.chunks.filter((c) => c.offset >= earliest);
    const rest = collector();
    const reattached = await attach(s, earliest, rest.handlers);
    await until(() => rest.chunks.length === retained.length);
    expect(rest.chunks.map((c) => c.offset)).toEqual(retained.map((c) => c.offset));
    expect(rest.lines().at(-1)).toBe(`line-${LINES}`);
    // New output continues the absolute offsets.
    const before = rest.chunks.length;
    const linesBefore = rest.lines().length;
    reattached.write('emit 3\n');
    await until(() => rest.lines().length >= linesBefore + 3);
    expect(rest.chunks[before]!.offset).toBe(gap.endOffset);
    expect(lastNumber(rest.lines().at(-1)!)).toBe(LINES + 3);
    reattached.close();
  });

  it('protects data at or after the acknowledged offset even over the soft cap', async () => {
    const s = await start('protected', { segmentBytes: SEGMENT_BYTES, maxLogBytes: SEGMENT_BYTES, hardMaxLogBytes: HUGE_BYTES });
    const { client, seen } = await emit(s, LINES);
    const ackedIndex = Math.floor(seen.chunks.length / 3);
    const acked = seen.chunks[ackedIndex]!.nextOffset;
    const linesBeforeAck = linesIn(seen.chunks.slice(0, ackedIndex + 1)).length;
    client.ack(acked);
    await until(() => segments(s.directory)[0]!.start > 0);
    const earliest = segments(s.directory)[0]!.start;
    expect(earliest).toBeLessThanOrEqual(acked);
    // The segment holding the acknowledged offset survives, so the client can still resume from it.
    const resumed = collector();
    const resumedClient = await attach(s, acked, resumed.handlers);
    await until(() => resumed.lines().length === LINES - linesBeforeAck);
    resumedClient.close();
    expect(resumed.lines()[0]).toBe(`line-${linesBeforeAck + 1}`);
    client.close();
  });

  it('deletes unacknowledged data past the hard cap', async () => {
    const s = await start('hard', { segmentBytes: SEGMENT_BYTES, maxLogBytes: SEGMENT_BYTES, hardMaxLogBytes: SOFT_CAP_BYTES });
    const { client } = await emit(s, LINES);
    client.close();
    const files = segments(s.directory);
    expect(files[0]!.start).toBeGreaterThan(0);
    expect(files.reduce((sum, f) => sum + f.size, 0)).toBeLessThanOrEqual(SOFT_CAP_BYTES);
    const refused = collector();
    await expect(attach(s, 0, refused.handlers)).rejects.toBeInstanceOf(SupervisorRetentionError);
    await delay(50);
    expect(refused.chunks).toEqual([]);
  });

  it('rejects an ack that is not a record boundary or lies beyond the end, and ignores one below the earliest offset', async () => {
    const s = await start('ackcheck', { segmentBytes: SEGMENT_BYTES, maxLogBytes: SEGMENT_BYTES, hardMaxLogBytes: HUGE_BYTES });
    const { client, seen } = await emit(s, 12);
    const end = seen.chunks.at(-1)!.nextOffset;
    client.ack(seen.chunks[Math.floor(seen.chunks.length / 4)]!.nextOffset);
    client.ack(end);
    await until(() => segments(s.directory)[0]!.start > 0);
    client.ack(0); // below the earliest offset: harmless
    await delay(100);
    for (const bad of [seen.chunks.at(-1)!.offset + 1, end + 5]) {
      let closed: Error | undefined;
      const probe = await attach(s, end, { output: () => {}, close: (e) => { closed ??= e; } });
      probe.ack(bad);
      await until(() => closed !== undefined);
      expect(closed).toBeInstanceOf(Error);
    }
    client.close();
  });

  it('truncates a torn tail in the newest segment and continues offsets when the directory is reused', async () => {
    const limits = { segmentBytes: SEGMENT_BYTES, maxLogBytes: HUGE_BYTES, hardMaxLogBytes: HUGE_BYTES };
    const first = await start('reuse', limits);
    const { client, seen } = await emit(first, 12);
    const end = seen.chunks.at(-1)!.nextOffset;
    client.stop();
    await until(() => !existsSync(join(first.directory, LOCK_FILE)));
    const newest = segments(first.directory).at(-1)!;
    const newestPath = join(first.directory, `output-${String(newest.start).padStart(16, '0')}.seg`);
    appendFileSync(newestPath, encodeLogRecord('stdout', Buffer.from('torn-record')).subarray(0, 8));

    const second = await start('reuse', limits);
    // The new child's ready line is appended at startup, possibly after the attach below; wait for it so the replay end is fixed.
    await until(() => { const newestNow = segments(second.directory).at(-1)!; return newestNow.start + newestNow.size >= end + READY_RECORD_BYTES; });
    // The torn bytes are gone: the replay end below is exactly the old end plus the new ready record.
    const replayed = collector();
    const reattached = await attach(second, 0, replayed.handlers);
    await until(() => replayed.chunks.length >= seen.chunks.length);
    expect(replayed.chunks.slice(0, seen.chunks.length).map((c) => c.offset)).toEqual(seen.chunks.map((c) => c.offset));
    expect(reattached.replayEndOffset).toBe(end + READY_RECORD_BYTES);
    reattached.write('emit 1\n');
    await until(() => replayed.chunks.some((c) => c.offset >= end && c.data.toString().startsWith('line-')));
    expect(replayed.chunks.find((c) => c.offset >= end && c.data.toString().startsWith('line-'))!.offset).toBe(end + replayed.chunks.filter((c) => c.offset >= end && !c.data.toString().startsWith('line-')).reduce((sum, c) => sum + 5 + c.data.length, 0));
    reattached.close();
  });

  it('migrates a legacy single-file log to the first segment', async () => {
    const legacy = Buffer.concat([encodeLogRecord('stdout', Buffer.from('old-one\n')), encodeLogRecord('stderr', Buffer.from('old-two\n'))]);
    const s = await start('legacy', { segmentBytes: SEGMENT_BYTES, maxLogBytes: HUGE_BYTES, hardMaxLogBytes: HUGE_BYTES }, legacy);
    expect(existsSync(join(s.directory, OUTPUT_LOG_FILE))).toBe(false);
    expect(readdirSync(s.directory)).toContain('output-0000000000000000.seg');
    const seen = collector();
    const client = await attach(s, 0, seen.handlers);
    await until(() => seen.chunks.length >= 2);
    client.close();
    expect(seen.chunks[0]!.data.toString()).toBe('old-one\n');
    expect(seen.chunks[1]!.offset).toBe(5 + 8);
  });

  /** A raw client that attaches at 0, acknowledges `ackOffset`, and reads nothing until `resume()`. */
  function slowClient(s: Started, ackOffset: number, command: string) {
    const socket: Socket = connect(s.ready.socketPath);
    socket.on('error', () => {});
    socket.pause();
    const decoder = new FrameDecoder();
    const frames: Frame[] = [];
    let ended = false;
    socket.on('data', (chunk) => { frames.push(...decoder.push(chunk)); });
    socket.on('close', () => { ended = true; });
    socket.write(Buffer.concat([
      encodeFrame({ type: 'attach', ackedOffset: 0, token: s.ready.token }),
      encodeFrame({ type: 'ack', offset: ackOffset }),
      encodeFrame({ type: 'input', data: Buffer.from(command) }),
    ]));
    return { frames, send: (frame: Frame) => { socket.write(encodeFrame(frame)); }, resume: () => socket.resume(), isEnded: () => ended, close: () => socket.destroy() };
  }

  const SEEDED_END = SEEDED_SEGMENTS * SEEDED_RECORD_BYTES;

  it('replays a multi-segment log to a slow client without losing segments that new output and trim would delete', async () => {
    const s = await start('slow', { segmentBytes: SEEDED_RECORD_BYTES + 100, maxLogBytes: SEEDED_RECORD_BYTES + 100, hardMaxLogBytes: HUGE_BYTES }, undefined, SEEDED_SEGMENTS);
    expect(segments(s.directory)).toHaveLength(SEEDED_SEGMENTS);
    const client = slowClient(s, SEEDED_END, 'emit 3\n');
    // The new output makes the supervisor append and trim while the replay is stalled on the unread socket.
    const logEnd = (): number => { const newest = segments(s.directory).at(-1)!; return newest.start + newest.size; };
    await until(() => logEnd() >= SEEDED_END + READY_RECORD_BYTES + EMIT_THREE_BYTES);
    // Everything the replay has not yet read is still on disk although the client acknowledged the whole log.
    expect(segments(s.directory).length).toBeGreaterThan(1);
    client.resume();
    await until(() => client.frames.filter((f) => f.type === 'output').length === SEEDED_SEGMENTS + CHILD_OUTPUT_RECORDS);
    const outputs = client.frames.filter((f): f is Extract<Frame, { type: 'output' }> => f.type === 'output');
    outputs.slice(0, SEEDED_SEGMENTS).forEach((o, i) => {
      expect(o.offset).toBe(i * SEEDED_RECORD_BYTES);
      expect(o.data.length).toBe(MAX_RECORD_DATA_BYTES);
      expect(o.data[0]).toBe(65 + i);
    });
    expect(outputs[SEEDED_SEGMENTS]!.offset).toBe(SEEDED_END);
    expect(client.frames.some((f) => f.type === 'error')).toBe(false);
    // Once the replay finishes the pin is gone and the acknowledged data is trimmed.
    await until(() => segments(s.directory)[0]!.start > 0);
    client.close();
  });

  it('aborts a stalled replay with an error when the hard cap deletes the unread range', async () => {
    // The seeded log fits the hard cap when opened; only the blast, appended while the replay is stalled, pushes it over.
    const s = await start('slowhard', { segmentBytes: SEEDED_RECORD_BYTES + 100, maxLogBytes: SEEDED_RECORD_BYTES + 100, hardMaxLogBytes: SEEDED_END + 2 * SEEDED_RECORD_BYTES }, undefined, SEEDED_SEGMENTS);
    expect(segments(s.directory)[0]!.start).toBe(0);
    const client = slowClient(s, 0, `blast ${BLAST_RECORDS}\n`);
    await until(() => segments(s.directory)[0]!.start > 0);
    client.resume();
    await until(() => client.frames.some((f) => f.type === 'error') && client.isEnded());
    const outputs = client.frames.filter((f): f is Extract<Frame, { type: 'output' }> => f.type === 'output');
    outputs.forEach((o, i) => expect(o.offset).toBe(i * SEEDED_RECORD_BYTES));
    expect(outputs.length).toBeLessThan(SEEDED_SEGMENTS);
    client.close();
  });

  it('lets a stalled replaying client finish its replay and receive the exit frame when stop shuts the supervisor down', async () => {
    const s = await start('stopreplay', { segmentBytes: SEEDED_RECORD_BYTES + 100, maxLogBytes: HUGE_BYTES, hardMaxLogBytes: HUGE_BYTES }, undefined, SEEDED_SEGMENTS);
    const client = slowClient(s, 0, 'noop\n');
    client.send({ type: 'stop' });
    await until(() => existsSync(join(s.directory, EXIT_FILE)));
    // The supervisor has recorded the exit and must still be serving the unread replay.
    await delay(STOP_SETTLE_MS);
    expect(existsSync(join(s.directory, LOCK_FILE))).toBe(true);
    client.resume();
    await until(() => client.frames.some((f) => f.type === 'exit') && client.isEnded());
    const outputs = client.frames.filter((f): f is Extract<Frame, { type: 'output' }> => f.type === 'output');
    outputs.slice(0, SEEDED_SEGMENTS).forEach((o, i) => expect(o.offset).toBe(i * SEEDED_RECORD_BYTES));
    expect(outputs.length).toBeGreaterThanOrEqual(SEEDED_SEGMENTS);
    const last = client.frames.at(-1)!;
    expect(last).toMatchObject({ type: 'exit', reason: 'stop' });
    expect(client.frames.some((f) => f.type === 'error')).toBe(false);
    await until(() => !existsSync(join(s.directory, LOCK_FILE)));
    client.close();
  });
});
