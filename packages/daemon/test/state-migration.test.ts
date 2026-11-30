import { mkdirSync, mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  defaultLegacyProbe,
  migrateLegacyState,
  type LegacyLivenessProbe,
  type Liveness,
} from '../src/state-migration.js';

const DEAD_PID = 2_147_000_000;
const OLD_DAEMON_PID = 4242;
const SUPERVISOR_PID = 5151;
const OLD_FILE_AGE_S = 3_600;

let home: string;
let tmp: string;

const legacy = (): string => join(home, '.vsagent');
const current = (): string => join(home, '.sessionplane');

function probe(overrides: { daemon?: Liveness; supervisor?: Liveness } = {}): LegacyLivenessProbe {
  return {
    daemon: async () => overrides.daemon ?? 'dead',
    supervisor: async () => overrides.supervisor ?? 'dead',
  };
}

function seedLegacy(options: { registration?: boolean; supervisor?: boolean } = {}): void {
  mkdirSync(join(legacy(), 'jobs', 'job-1'), { recursive: true });
  writeFileSync(join(legacy(), 'read-state.json'), '{"a":1}');
  writeFileSync(join(legacy(), 'jobs', 'job-1', 'job.json'), '{"id":"job-1"}');
  if (options.registration) writeFileSync(join(legacy(), 'daemon.json'), JSON.stringify({ pid: OLD_DAEMON_PID, port: 1, token: 't' }));
  if (options.supervisor) {
    writeFileSync(
      join(legacy(), 'jobs', 'job-1', 'supervisor.json'),
      JSON.stringify({ version: 1, jobId: 'job-1', supervisor: { pid: SUPERVISOR_PID, procStart: 'start', verifiedAt: 'x' } }),
    );
  }
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'migration-home-'));
  tmp = mkdtempSync(join(tmpdir(), 'migration-tmp-'));
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  rmSync(tmp, { recursive: true, force: true });
});

describe('migrateLegacyState', () => {
  it('does nothing when there is no legacy directory', async () => {
    const result = await migrateLegacyState({ env: {}, home, tmp, probe: probe() });
    expect(result).toEqual({ outcome: 'skipped', reason: 'no-legacy-directory' });
    expect(existsSync(current())).toBe(false);
  });

  it('leaves the legacy directory alone when the new one already exists', async () => {
    seedLegacy();
    mkdirSync(current());
    const result = await migrateLegacyState({ env: {}, home, tmp, probe: probe() });
    expect(result).toEqual({ outcome: 'skipped', reason: 'state-directory-exists' });
    expect(existsSync(join(legacy(), 'read-state.json'))).toBe(true);
  });

  it('skips when SESSIONPLANE_HOME is set', async () => {
    seedLegacy();
    const result = await migrateLegacyState({ env: { SESSIONPLANE_HOME: '/elsewhere' }, home, tmp, probe: probe() });
    expect(result).toEqual({ outcome: 'skipped', reason: 'env-override' });
    expect(existsSync(legacy())).toBe(true);
    expect(existsSync(current())).toBe(false);
  });

  it('moves a quiescent legacy directory with its contents', async () => {
    seedLegacy({ registration: true, supervisor: true });
    const result = await migrateLegacyState({ env: {}, home, tmp, probe: probe() });
    expect(result.outcome).toBe('migrated');
    expect(existsSync(legacy())).toBe(false);
    expect(readFileSync(join(current(), 'read-state.json'), 'utf8')).toBe('{"a":1}');
    expect(readFileSync(join(current(), 'jobs', 'job-1', 'job.json'), 'utf8')).toBe('{"id":"job-1"}');
  });

  it('refuses while the old daemon is alive and creates nothing', async () => {
    seedLegacy({ registration: true });
    const result = await migrateLegacyState({ env: {}, home, tmp, probe: probe({ daemon: 'alive' }) });
    expect(result.outcome).toBe('refused');
    if (result.outcome === 'refused') {
      expect(result.message).toContain(`pid ${OLD_DAEMON_PID}`);
      expect(result.message).toContain('Stop the old vsagent daemon');
    }
    expect(existsSync(current())).toBe(false);
    expect(existsSync(join(legacy(), 'read-state.json'))).toBe(true);
  });

  it('refuses while an old daemon holds the startup lock', async () => {
    seedLegacy();
    mkdirSync(join(legacy(), 'daemon.lock'));
    writeFileSync(join(legacy(), 'daemon.lock', 'owner-x.json'), JSON.stringify({ pid: OLD_DAEMON_PID }));
    const result = await migrateLegacyState({ env: {}, home, tmp, probe: probe({ daemon: 'alive' }) });
    expect(result.outcome).toBe('refused');
    expect(existsSync(current())).toBe(false);
  });

  it('refuses while a job supervisor is alive and names the job', async () => {
    seedLegacy({ supervisor: true });
    const result = await migrateLegacyState({ env: {}, home, tmp, probe: probe({ supervisor: 'alive' }) });
    expect(result.outcome).toBe('refused');
    if (result.outcome === 'refused') expect(result.message).toContain(`job job-1 supervisor pid ${SUPERVISOR_PID}`);
    expect(existsSync(current())).toBe(false);
  });

  it('refuses when liveness is unknown', async () => {
    seedLegacy({ registration: true });
    const result = await migrateLegacyState({ env: {}, home, tmp, probe: probe({ daemon: 'unknown' }) });
    expect(result.outcome).toBe('refused');
    if (result.outcome === 'refused') expect(result.message).toContain('could not be verified');
    expect(existsSync(current())).toBe(false);
  });

  it('refuses when a registration or supervisor descriptor is unreadable', async () => {
    seedLegacy();
    writeFileSync(join(legacy(), 'daemon.json'), '{not json');
    const result = await migrateLegacyState({ env: {}, home, tmp, probe: probe() });
    expect(result.outcome).toBe('refused');
    expect(existsSync(current())).toBe(false);
  });

  it('refuses without changing either directory when the rename fails', async () => {
    seedLegacy();
    const failure = Object.assign(new Error('cross-device link'), { code: 'EXDEV' });
    const result = await migrateLegacyState({ env: {}, home, tmp, probe: probe(), rename: async () => { throw failure; } });
    expect(result.outcome).toBe('refused');
    if (result.outcome === 'refused') expect(result.message).toContain('EXDEV');
    expect(existsSync(current())).toBe(false);
    expect(readFileSync(join(legacy(), 'read-state.json'), 'utf8')).toBe('{"a":1}');
  });

  it('skips instead of refusing when a concurrent startup completed the move', async () => {
    seedLegacy();
    const racing = async (): Promise<void> => {
      mkdirSync(current());
      rmSync(legacy(), { recursive: true });
      throw Object.assign(new Error('gone'), { code: 'ENOENT' });
    };
    const result = await migrateLegacyState({ env: {}, home, tmp, probe: probe(), rename: racing });
    expect(result).toEqual({ outcome: 'skipped', reason: 'state-directory-exists' });
  });

  it('passes the recorded start time of a lock owner to the probe', async () => {
    seedLegacy();
    mkdirSync(join(legacy(), 'daemon.lock'));
    writeFileSync(join(legacy(), 'daemon.lock', 'owner-x.json'), JSON.stringify({ pid: OLD_DAEMON_PID, procStart: 'Thu Jan  1 00:00:00 1970' }));
    const seen: Array<string | undefined> = [];
    const spy: LegacyLivenessProbe = { daemon: async (r) => { seen.push(r.procStart); return 'dead'; }, supervisor: async () => 'dead' };
    const result = await migrateLegacyState({ env: {}, home, tmp, probe: spy });
    expect(result.outcome).toBe('migrated');
    expect(seen).toEqual(['Thu Jan  1 00:00:00 1970']);
  });

  it('removes only dead vsagent-codex temp dirs after a move', async () => {
    seedLegacy();
    const make = (name: string, record?: object): string => {
      const dir = join(tmp, name);
      mkdirSync(dir);
      if (record !== undefined) writeFileSync(join(dir, 'server.json'), JSON.stringify(record));
      const old = Date.now() / 1000 - OLD_FILE_AGE_S;
      utimesSync(dir, old, old);
      return dir;
    };
    const dead = make('vsagent-codex-dead', { server: { pid: DEAD_PID, start: 'x' }, owner: { pid: DEAD_PID, start: 'x' } });
    const orphanNoRecord = make('vsagent-codex-norecord');
    const live = make('vsagent-codex-live', { server: { pid: process.pid, start: 'x' }, owner: { pid: DEAD_PID, start: 'x' } });
    const liveStart = (await import('node:child_process')).execFileSync('ps', ['-o', 'lstart=', '-p', String(process.pid)], { encoding: 'utf8' }).trim();
    writeFileSync(join(live, 'server.json'), JSON.stringify({ server: { pid: process.pid, start: liveStart }, owner: { pid: DEAD_PID, start: 'x' } }));
    const unrelated = make('other-dir');
    const sessionplane = make('sessionplane-codex-new', { server: { pid: DEAD_PID, start: 'x' } });

    const result = await migrateLegacyState({ env: {}, home, tmp, probe: probe() });
    expect(result.outcome === 'migrated' && result.removedTempDirs.sort()).toEqual([dead, orphanNoRecord].sort());
    expect(existsSync(dead)).toBe(false);
    expect(existsSync(orphanNoRecord)).toBe(false);
    expect(existsSync(live)).toBe(true);
    expect(existsSync(unrelated)).toBe(true);
    expect(existsSync(sessionplane)).toBe(true);
  });

  it('does not sweep temp dirs when it refuses', async () => {
    seedLegacy({ registration: true });
    const dir = join(tmp, 'vsagent-codex-dead');
    mkdirSync(dir);
    await migrateLegacyState({ env: {}, home, tmp, probe: probe({ daemon: 'alive' }) });
    expect(existsSync(dir)).toBe(true);
  });
});

describe('defaultLegacyProbe', () => {
  it('reports a nonexistent daemon pid as dead', async () => {
    expect(await defaultLegacyProbe.daemon({ pid: DEAD_PID })).toBe('dead');
  });

  it('treats a live pid with no health answer and no start proof as unknown', async () => {
    expect(await defaultLegacyProbe.daemon({ pid: process.pid })).toBe('unknown');
  });

  it.skipIf(process.platform === 'linux')('treats a pid started long after the registration as a recycled pid', async () => {
    expect(await defaultLegacyProbe.daemon({ pid: process.pid, startedAt: Date.now() + 3_600_000 })).toBe('unknown');
    expect(await defaultLegacyProbe.daemon({ pid: process.pid, startedAt: 0 })).toBe('dead');
  });

  it('treats a live pid whose recorded start time differs as dead, and ignores non-lstart start formats', async () => {
    expect(await defaultLegacyProbe.daemon({ pid: process.pid, procStart: 'Thu Jan  1 00:00:00 1970' })).toBe('dead');
  });

  it('classifies supervisors by pid plus start time', async () => {
    expect(await defaultLegacyProbe.supervisor({ pid: DEAD_PID, procStart: 'x' })).toBe('dead');
    expect(await defaultLegacyProbe.supervisor({ pid: process.pid, procStart: 'not the start time' })).toBe('dead');
  });
});
