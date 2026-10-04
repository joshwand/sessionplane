import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RunnerSupervisorClient } from '../../src/supervisor/client.js';
import { EXIT_FILE, runRunnerSupervisor } from '../../src/supervisor/runner-supervisor.js';
import type { ExitInfo, ExitReason } from '../../src/supervisor/protocol.js';
import type { OutputLogIo } from '../../src/supervisor/output-log.js';

const KILL_GRACE_MS = 300;
const FINISH_TIMEOUT_MS = 15_000;
/** Appends that succeed before the simulated disk starts failing: the child's 'ready' line. */
const WRITES_BEFORE_FAILURE = 1;

// Echoes stdin so a test can trigger appends on demand.
const CHILD_SOURCE = `
process.stdin.on('data', (d) => process.stdout.write('echo:' + d));
process.stdout.write('ready\\n');
setInterval(() => {}, 1000);
`;

let workDir: string;
beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), 'rsup-fail-'));
  writeFileSync(join(workDir, 'child.js'), CHILD_SOURCE);
});
afterAll(() => { rmSync(workDir, { recursive: true, force: true }); });

function failingIo(truncateWorks: boolean): OutputLogIo {
  let writes = 0;
  return {
    write: (fd, buffer, offset, length) => {
      if (++writes <= WRITES_BEFORE_FAILURE) return writeSync(fd, buffer, offset, length);
      throw new Error('ENOSPC');
    },
    ...(truncateWorks ? {} : { truncate: () => { throw new Error('EIO'); } }),
  };
}

describe.each([[true], [false]])('output log write failure (truncate works: %s)', (truncateWorks) => {
  it('stops the child, records the log-failure reason and tells the client', async () => {
    const directory = join(workDir, `fail-${truncateWorks}`);
    mkdirSync(directory, { recursive: true });
    const { ready, finished } = await runRunnerSupervisor({
      directory, executable: process.execPath, args: [join(workDir, 'child.js')], cwd: workDir,
      killGraceMs: KILL_GRACE_MS, idleTimeoutMs: 0, logIo: failingIo(truncateWorks),
    });
    let exitNotice: (ExitInfo & { reason: ExitReason }) | undefined;
    const client = await RunnerSupervisorClient.connect({
      socketPath: ready.socketPath, token: ready.token, ackedOffset: 0,
      handlers: { output: () => {}, exit: (notice) => { exitNotice = notice; } },
    });
    client.write('hello\n');
    await Promise.race([finished, new Promise((_, reject) => setTimeout(() => reject(new Error('supervisor did not finish')), FINISH_TIMEOUT_MS))]);
    expect(JSON.parse(readFileSync(join(directory, EXIT_FILE), 'utf8'))).toMatchObject({ reason: 'log-failure', signal: 'SIGTERM' });
    expect(exitNotice?.reason).toBe('log-failure');
    client.close();
  }, FINISH_TIMEOUT_MS + 5_000);
});
