import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { DaemonServer } from '../src/server.js';

const homes: string[] = [];
afterEach(async () => { await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true }))); });

describe('retirement cleanup ports', () => {
  it('treats an already-removed validated quarantine as a retryable successful cleanup', async () => {
    const home = await mkdtemp(join(tmpdir(), 'sessionplane-retirement-port-')); homes.push(home);
    const stateDir = join(home, '.sessionplane'); const quarantine = join(stateDir, 'job-quarantine'); const target = join(quarantine, 'expired-safe');
    await mkdir(target, { recursive: true });
    const server: any = new DaemonServer({ claudeDir: join(home, '.claude'), claudeStateFile: join(home, '.claude.json'), stateDir });
    await expect(server.deleteRetirementQuarantine(target)).resolves.toBeUndefined();
    await expect(server.deleteRetirementQuarantine(target)).resolves.toBeUndefined();
  });
});
