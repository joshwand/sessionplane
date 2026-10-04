import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { launchRunnerSupervisor, RunnerSupervisorClient, SupervisorRetentionError, type OutputChunk } from '../../src/supervisor/client.js';
import { encodeLogRecord } from '../../src/supervisor/protocol.js';
import { LOCK_FILE, OUTPUT_LOG_FILE } from '../../src/supervisor/runner-supervisor.js';

/** Tiny sizes so a few dozen lines exercise rolling and deletion. */
const SEGMENT_BYTES = 100;
const SOFT_CAP_BYTES = 200;
const HUGE_BYTES = 10_000_000;
const LINE_WIDTH = 20;
const LINE_GAP_MS = 4;
const LINES = 30;
const SEGMENT_FILE = /^output-(\d{16})\.seg$/;

// On "emit N" prints N fixed-width numbered lines, one write each, spaced apart so each is its own log record.
const CHILD_SOURCE = `
let seq = 0;
process.stdin.on('data', (d) => {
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
}, 30_000);

afterAll(() => {
  for (const pid of pids) { try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ } }
  rmSync(workDir, { recursive: true, force: true });
});

interface Limits { segmentBytes: number; maxLogBytes: number; hardMaxLogBytes: number; }

async function start(name: string, limits: Limits, seedLegacy?: Buffer) {
  const directory = join(workDir, name);
  mkdirSync(directory, { recursive: true });
  if (seedLegacy) writeFileSync(join(directory, OUTPUT_LOG_FILE), seedLegacy);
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

async function until(predicate: () => boolean, ms = 3_000): Promise<void> {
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

const lastNumber = (line: string): number => Number(line.slice('line-'.length));

describe('output log retention', () => {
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
    const middle = seen.chunks[LINES - 7]!;
    const tail = collector();
    const tailClient = await attach(s, middle.offset, tail.handlers);
    await until(() => tail.lines().length === 8);
    tailClient.close();
    expect(tail.chunks[0]!.offset).toBe(middle.offset);
    expect(tail.lines()[7]).toBe(`line-${LINES}`);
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
    await until(() => segments(s.directory)[0]!.start > 0);
    client.close();
    const files = segments(s.directory);
    const earliest = files[0]!.start;
    expect(files.reduce((sum, f) => sum + f.size, 0)).toBeLessThanOrEqual(SOFT_CAP_BYTES);

    const error = await attach(s, 0, collector().handlers).catch((e: unknown) => e);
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
    reattached.write('emit 3\n');
    await until(() => rest.chunks.length >= before + 3);
    expect(rest.chunks[before]!.offset).toBe(gap.endOffset);
    expect(lastNumber(rest.lines().at(-1)!)).toBe(LINES + 3);
    reattached.close();
  });

  it('protects data at or after the acknowledged offset even over the soft cap', async () => {
    const s = await start('protected', { segmentBytes: SEGMENT_BYTES, maxLogBytes: SEGMENT_BYTES, hardMaxLogBytes: HUGE_BYTES });
    const { client, seen } = await emit(s, LINES);
    const acked = seen.chunks[10]!.nextOffset;
    client.ack(acked);
    await until(() => segments(s.directory)[0]!.start > 0);
    const earliest = segments(s.directory)[0]!.start;
    expect(earliest).toBeLessThanOrEqual(acked);
    // The segment holding the acknowledged offset survives, so the client can still resume from it.
    const resumed = collector();
    const resumedClient = await attach(s, acked, resumed.handlers);
    await until(() => resumed.lines().length === LINES - 10);
    resumedClient.close();
    expect(resumed.lines()[0]).toBe('line-11');
    client.close();
  });

  it('deletes unacknowledged data past the hard cap', async () => {
    const s = await start('hard', { segmentBytes: SEGMENT_BYTES, maxLogBytes: SEGMENT_BYTES, hardMaxLogBytes: SOFT_CAP_BYTES });
    const { client } = await emit(s, LINES);
    client.close();
    const files = segments(s.directory);
    expect(files[0]!.start).toBeGreaterThan(0);
    expect(files.reduce((sum, f) => sum + f.size, 0)).toBeLessThanOrEqual(SOFT_CAP_BYTES);
    await expect(attach(s, 0, collector().handlers)).rejects.toBeInstanceOf(SupervisorRetentionError);
  });

  it('rejects an ack that is not a record boundary or lies beyond the end, and ignores one below the earliest offset', async () => {
    const s = await start('ackcheck', { segmentBytes: SEGMENT_BYTES, maxLogBytes: SEGMENT_BYTES, hardMaxLogBytes: HUGE_BYTES });
    const { client, seen } = await emit(s, 12);
    const end = seen.chunks.at(-1)!.nextOffset;
    client.ack(seen.chunks[3]!.nextOffset);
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
    expect(statSync(newestPath).size).toBe(newest.size);
    const replayed = collector();
    const reattached = await attach(second, 0, replayed.handlers);
    await until(() => replayed.chunks.length >= seen.chunks.length);
    expect(replayed.chunks.slice(0, seen.chunks.length).map((c) => c.offset)).toEqual(seen.chunks.map((c) => c.offset));
    expect(reattached.replayEndOffset).toBe(end);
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
});
