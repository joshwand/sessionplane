import { describe, expect, it } from 'vitest';
import {
  captureLayout, installArgs, isDaemonCommand, launchArgs, launchEnv, parseCaptureArgs, parseDaemonRecord, sashDragTarget, selectSteps, shotPath, showsAllProjects,
} from './capture-lib.mjs';

const layout = captureLayout('/tmp/x');

describe('capture-lib', () => {
  it('derives the capture layout under the scratch root', () => {
    expect(layout.daemonFile).toBe('/tmp/x/home/.sessionplane/daemon.json');
    expect(layout.sidebarShot).toBe('/tmp/x/out/sidebar.png');
  });

  it('isolates user data and extensions in install and launch args', () => {
    expect(installArgs(layout, '/a.vsix')).toContain('--extensions-dir=/tmp/x/extensions');
    const args = launchArgs(layout, '/tmp/x/projects/p');
    expect(args).toContain('--user-data-dir=/tmp/x/user-data');
    expect(args).toContain('--new-window');
    expect(args).toContain('--use-mock-keychain');
    expect(args.at(-1)).toBe('/tmp/x/projects/p');
  });

  it('points HOME at the scratch home and drops inherited overrides', () => {
    const env = launchEnv({ HOME: '/real', SESSIONPLANE_HOME: '/real/.sp', ELECTRON_RUN_AS_NODE: '1' }, layout);
    expect(env.HOME).toBe('/tmp/x/home');
    expect(env.SESSIONPLANE_HOME).toBeUndefined();
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
  });

  it('parses daemon records and rejects bad pids', () => {
    expect(parseDaemonRecord('{"pid":42,"port":7}')).toEqual({ pid: 42, port: 7 });
    expect(() => parseDaemonRecord('{"pid":1}')).toThrow();
    expect(() => parseDaemonRecord('{}')).toThrow();
  });

  it('recognises the daemon command line', () => {
    expect(isDaemonCommand('node /x/sessionplane/dist/daemon.js')).toBe(true);
    expect(isDaemonCommand('vim notes.txt')).toBe(false);
  });

  it('checks that all project names are visible', () => {
    expect(showsAllProjects('a todo-cli b word-stats', ['todo-cli', 'word-stats'])).toBe(true);
    expect(showsAllProjects('todo-cli', ['todo-cli', 'bakery-site'])).toBe(false);
  });

  it('builds shot paths from the layout', () => {
    expect(shotPath(layout, 'chat')).toBe('/tmp/x/out/chat.png');
  });

  it('selects steps by name and rejects unknown names', () => {
    const steps = [{ name: 'a' }, { name: 'b' }, { name: 'c' }];
    expect(selectSteps(steps, []).map((s) => s.name)).toEqual(['a', 'b', 'c']);
    expect(selectSteps(steps, ['c', 'a']).map((s) => s.name)).toEqual(['a', 'c']);
    expect(() => selectSteps(steps, ['z'])).toThrow(/Unknown shot/);
  });

  it('parses capture arguments', () => {
    expect(parseCaptureArgs([])).toEqual({ only: [], skipBuild: false });
    expect(parseCaptureArgs(['--skip-build', '--only', 'chat,settings'])).toEqual({ only: ['chat', 'settings'], skipBuild: true });
    expect(parseCaptureArgs(['--only=chat']).only).toEqual(['chat']);
    expect(() => parseCaptureArgs(['--bogus'])).toThrow();
  });

  it('computes the sash drag target', () => {
    expect(sashDragTarget(300, 400, 300, 520)).toEqual({ x: 520, y: 400 });
    expect(sashDragTarget(600, 400, 600, 520)).toEqual({ x: 600, y: 400 });
  });
});
