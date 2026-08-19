// The daemon log file: where it goes, what a line looks like, and the two
// things that keep it from growing without bound (truncate on start, rotate
// when full).

import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { resolveEnv } from '../src/env.js';
import { configureLog, daemonLogPath, describeError, log } from '../src/log.js';

const root = mkdtempSync(join(tmpdir(), 'vsagent-log-'));

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function envAt(dir: string) {
  return resolveEnv({ VSAGENT_HOME: dir, VSAGENT_CLAUDE_DIR: join(dir, 'claude') });
}

describe('daemon log', () => {
  it('writes timestamped lines under VSAGENT_HOME and never under the home directory', () => {
    const dir = join(root, 'basic');
    const env = envAt(dir);
    expect(daemonLogPath(env)).toBe(join(dir, 'daemon.log'));
    configureLog(env);
    log('error', 'runner blew up');

    const contents = readFileSync(daemonLogPath(env), 'utf8');
    expect(contents).toContain('runner blew up');
    const line = contents.split('\n').find((l) => l.includes('runner blew up'))!;
    expect(line).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z ERROR runner blew up$/);
  });

  it('starts a fresh file when the log moves to a new home', () => {
    const dir = join(root, 'fresh');
    const env = envAt(dir);
    configureLog(env);
    log('info', 'first run');
    // A second daemon in the same directory starts the file over. Moving away
    // and back is what a real restart does to the singleton.
    configureLog(envAt(join(root, 'elsewhere')));
    configureLog(env);
    log('info', 'second run');

    const contents = readFileSync(daemonLogPath(env), 'utf8');
    expect(contents).toContain('second run');
    expect(contents).not.toContain('first run');
  });

  it('rotates rather than growing without bound', () => {
    const dir = join(root, 'rotate');
    const env = envAt(dir);
    configureLog(env);
    const path = daemonLogPath(env);
    // Stand in for a daemon that has been logging for weeks.
    writeFileSync(path, 'x'.repeat(3 * 1024 * 1024));
    log('info', 'after the flood');

    expect(statSync(path).size).toBeLessThan(1024);
    expect(readFileSync(path, 'utf8')).toContain('after the flood');
    expect(existsSync(join(dir, 'daemon.log.1'))).toBe(true);
  });

  it('renders a thrown Error with its stack', () => {
    const rendered = describeError(new Error('boom'));
    expect(rendered).toContain('boom');
    expect(rendered).toContain('log.test.ts');
    expect(describeError('plain string')).toBe('plain string');
  });
});
