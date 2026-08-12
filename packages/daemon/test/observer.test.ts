import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { Observer } from '../src/observer.js';
import type { DaemonEnv } from '../src/env.js';

const root = mkdtempSync(join(tmpdir(), 'vsagent-observer-'));
const claudeDir = join(root, '.claude');
mkdirSync(join(claudeDir, 'sessions'), { recursive: true });
mkdirSync(join(claudeDir, 'jobs'), { recursive: true });

const env: DaemonEnv = {
  claudeDir,
  claudeStateFile: join(root, '.claude.json'),
  vsagentDir: join(root, '.vsagent'),
};

afterAll(() => rmSync(root, { recursive: true, force: true }));

// The CLI writes procStart as `ps lstart` text rendered in UTC; build fixtures
// the same way so they only validate if the observer also probes in UTC.
function utcProcStart(pid: number): string {
  return execFileSync('ps', ['-p', String(pid), '-o', 'lstart='], {
    encoding: 'utf8',
    env: { ...process.env, TZ: 'UTC' },
  }).trim();
}

describe('Observer', () => {
  it('derives statuses from live process files, job state, and auth flag', async () => {
    // Live process entry backed by THIS process (pid + procStart valid).
    writeFileSync(
      join(claudeDir, 'sessions', `${process.pid}.json`),
      JSON.stringify({
        pid: process.pid,
        sessionId: 'live-1111',
        status: 'busy',
        procStart: utcProcStart(process.pid),
        kind: 'interactive',
      }),
    );
    // Stale process entry: dead pid.
    writeFileSync(
      join(claudeDir, 'sessions', '999999.json'),
      JSON.stringify({ pid: 999999, sessionId: 'stale-2222', status: 'busy' }),
    );
    // Background job blocked on input.
    mkdirSync(join(claudeDir, 'jobs', 'abcd1234'), { recursive: true });
    writeFileSync(
      join(claudeDir, 'jobs', 'abcd1234', 'state.json'),
      JSON.stringify({
        sessionId: 'job-3333',
        state: 'blocked',
        needs: 'Which option do you want?',
      }),
    );
    writeFileSync(
      join(claudeDir, 'daemon-auth-status.json'),
      JSON.stringify({ status: 'auth_required' }),
    );

    const changes: number[] = [];
    const observer = new Observer(env, (states) => changes.push(states.size));
    await observer.start();

    expect(observer.lookup('live-1111')?.status).toBe('running');
    expect(observer.lookup('live-1111')?.source).toBe('process');
    expect(observer.lookup('stale-2222')).toBeUndefined();
    expect(observer.lookup('job-3333')?.status).toBe('needs-input');
    expect(observer.lookup('job-3333')?.needs).toBe('Which option do you want?');
    expect(observer.authRequired).toBe(true);
    expect(changes.length).toBeGreaterThan(0);
    observer.dispose();
  });

  it('waiting processes map to needs-input and process entries win over jobs', async () => {
    writeFileSync(
      join(claudeDir, 'sessions', `${process.pid}.json`),
      JSON.stringify({
        pid: process.pid,
        sessionId: 'dual-4444',
        status: 'waiting',
        waitingFor: 'input needed',
        procStart: utcProcStart(process.pid),
      }),
    );
    mkdirSync(join(claudeDir, 'jobs', 'dual0000'), { recursive: true });
    writeFileSync(
      join(claudeDir, 'jobs', 'dual0000', 'state.json'),
      JSON.stringify({ sessionId: 'dual-4444', state: 'working' }),
    );
    rmSync(join(claudeDir, 'daemon-auth-status.json'), { force: true });

    const observer = new Observer(env, () => undefined);
    await observer.start();
    const state = observer.lookup('dual-4444');
    expect(state?.status).toBe('needs-input');
    expect(state?.needs).toBe('input needed');
    expect(state?.source).toBe('process');
    expect(observer.authRequired).toBe(false);
    observer.dispose();
  });

  it('resumed jobs attribute status to resumeSessionId, not the launch-time sessionId', async () => {
    mkdirSync(join(claudeDir, 'jobs', 'resumed01'), { recursive: true });
    writeFileSync(
      join(claudeDir, 'jobs', 'resumed01', 'state.json'),
      JSON.stringify({
        sessionId: 'original-5555',
        resumeSessionId: 'resumed-6666',
        state: 'working',
      }),
    );

    const observer = new Observer(env, () => undefined);
    await observer.start();
    expect(observer.lookup('resumed-6666')?.status).toBe('running');
    expect(observer.lookup('resumed-6666')?.sessionId).toBe('resumed-6666');
    expect(observer.lookup('original-5555')).toBeUndefined();
    observer.dispose();
  });

  it('validates a live pid whose procStart was rendered in UTC', async () => {
    // The CLI records lstart in UTC; spawn a real long-lived process and build
    // the fixture from its UTC-rendered lstart, as the writer does.
    const child = spawn('sleep', ['30'], { stdio: 'ignore' });
    try {
      writeFileSync(
        join(claudeDir, 'sessions', `${child.pid}.json`),
        JSON.stringify({
          pid: child.pid,
          sessionId: 'utc-7777',
          status: 'busy',
          procStart: utcProcStart(child.pid as number),
        }),
      );
      const observer = new Observer(env, () => undefined);
      await observer.start();
      expect(observer.lookup('utc-7777')?.status).toBe('running');
      expect(observer.lookup('utc-7777')?.pid).toBe(child.pid);
      observer.dispose();
    } finally {
      child.kill();
    }
  });

  it('job terminal states map to done/error', async () => {
    for (const [dir, state, expected] of [
      ['j-done', 'done', 'done'],
      ['j-fail', 'failed', 'error'],
      ['j-stop', 'stopped', 'done'],
    ] as const) {
      mkdirSync(join(claudeDir, 'jobs', dir), { recursive: true });
      writeFileSync(
        join(claudeDir, 'jobs', dir, 'state.json'),
        JSON.stringify({ sessionId: `${dir}-session`, state }),
      );
      const observer = new Observer(env, () => undefined);
      await observer.start();
      expect(observer.lookup(`${dir}-session`)?.status).toBe(expected);
      observer.dispose();
    }
  });
});
