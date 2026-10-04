import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { launchRunnerSupervisor, RunnerSupervisorClient, type OutputChunk } from '../../src/supervisor/client.js';
import { EXIT_FILE } from '../../src/supervisor/runner-supervisor.js';

const TICKS = 5;
const TICK_MS = 40;

// A non-Claude stdio program: echoes stdin lines to stdout, writes a marker to
// stderr at startup, and on "ticks" prints numbered lines then exits.
const CHILD_SOURCE = `
process.stderr.write('child-ready\\n');
let buf = '';
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (line === 'ticks') {
      let n = 0;
      const t = setInterval(() => { process.stdout.write('tick ' + (++n) + '\\n'); if (n === ${TICKS}) { clearInterval(t); process.exit(3); } }, ${TICK_MS});
    } else process.stdout.write('echo:' + line + '\\n');
  }
});
`;

let workDir: string;
let supervisorScript: string;
const supervisorPids: number[] = [];
const childPids: number[] = [];

beforeAll(async () => {
  workDir = mkdtempSync(join(tmpdir(), 'rsup-'));
  supervisorScript = join(workDir, 'runner-supervisor.mjs');
  await build({ entryPoints: [resolve(process.cwd(), 'src/supervisor/runner-supervisor-main.ts')], bundle: true, platform: 'node', format: 'esm', target: 'node20', outfile: supervisorScript, logLevel: 'silent' });
  writeFileSync(join(workDir, 'child.js'), CHILD_SOURCE);
}, 30_000);

afterAll(() => {
  for (const pid of [...childPids, ...supervisorPids]) { try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ } }
  rmSync(workDir, { recursive: true, force: true });
});

async function start(name: string) {
  const directory = join(workDir, name);
  const { mkdirSync } = await import('node:fs');
  mkdirSync(directory);
  const ready = await launchRunnerSupervisor({
    supervisorScript,
    config: { directory, executable: process.execPath, args: [join(workDir, 'child.js')], cwd: workDir, exitLingerMs: 5_000 },
  });
  supervisorPids.push(ready.pid);
  if (ready.childPid) childPids.push(ready.childPid);
  return { directory, ready };
}

function collector() {
  const chunks: OutputChunk[] = [];
  let exit: { code: number | null; endOffset: number } | undefined;
  return {
    chunks,
    get exit() { return exit; },
    handlers: { output: (c: OutputChunk) => { chunks.push(c); }, exit: (e: { code: number | null; endOffset: number }) => { exit = e; } },
    text: (stream: 'stdout' | 'stderr') => Buffer.concat(chunks.filter((c) => c.stream === stream).map((c) => c.data)).toString(),
  };
}

async function until(predicate: () => boolean, ms = 5_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await delay(10);
  }
}

const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };

describe('runner supervisor', () => {
  it('keeps the child running after the client leaves and serves a second client', async () => {
    const { ready } = await start('survive');
    const a = collector();
    const clientA = await RunnerSupervisorClient.connect({ socketPath: ready.socketPath, handlers: a.handlers });
    clientA.write('one\n');
    await until(() => a.text('stdout').includes('echo:one\n'));
    expect(a.text('stderr')).toBe('child-ready\n');
    clientA.close();
    await delay(100);
    expect(alive(ready.childPid!)).toBe(true);

    const b = collector();
    const clientB = await RunnerSupervisorClient.connect({ socketPath: ready.socketPath, handlers: b.handlers });
    clientB.write('two\n');
    await until(() => b.text('stdout').includes('echo:two\n'));
    expect(b.text('stdout')).toBe('echo:one\necho:two\n');
    clientB.close();
  });

  it('replays output produced while detached, in order, from the acknowledged offset', async () => {
    const { ready, directory } = await start('replay');
    const a = collector();
    const clientA = await RunnerSupervisorClient.connect({ socketPath: ready.socketPath, handlers: a.handlers });
    clientA.write('ticks\n');
    await until(() => a.text('stdout').includes('tick 1\n'));
    const acked = a.chunks.at(-1)!.nextOffset;
    clientA.ack(acked);
    clientA.close();

    await until(() => existsSync(join(directory, EXIT_FILE)));
    expect(JSON.parse(readFileSync(join(directory, EXIT_FILE), 'utf8')).code).toBe(3);

    const b = collector();
    const clientB = await RunnerSupervisorClient.connect({ socketPath: ready.socketPath, ackedOffset: acked, handlers: b.handlers });
    await until(() => b.exit !== undefined);
    const expected = Array.from({ length: TICKS - 1 }, (_, i) => `tick ${i + 2}\n`).join('');
    expect(b.text('stdout')).toBe(expected);
    expect(b.text('stderr')).toBe('');
    expect(b.chunks[0]!.offset).toBe(acked);
    expect(b.exit).toMatchObject({ code: 3 });
    expect(b.exit!.endOffset).toBe(b.chunks.at(-1)!.nextOffset);
    clientB.close();
  });

  it('rejects an acknowledged offset beyond the log', async () => {
    const { ready } = await start('badoffset');
    await expect(RunnerSupervisorClient.connect({ socketPath: ready.socketPath, ackedOffset: 1_000_000, handlers: { output: () => {} } })).rejects.toThrow(/beyond the log/);
  });

  it('retries the connection until the socket exists', async () => {
    await expect(RunnerSupervisorClient.connect({ socketPath: join(workDir, 'missing.sock'), connectTimeoutMs: 150, handlers: { output: () => {} } })).rejects.toThrow(/ENOENT/);
  });
});
