import { describe, expect, it } from 'vitest';
import {
  pageTextPatterns, findPageTextHits, captureLayout, installArgs, liveSettings, newPaths, planSteps, isDaemonCommand, launchArgs, launchEnv, parseCaptureArgs, parseDaemonRecord, sashDragTarget, selectSteps, shotPath, showsAllProjects,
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
    expect(args).toContain('--force-device-scale-factor=2');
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
    expect(parseCaptureArgs([])).toEqual({ only: [], skipBuild: false, live: false });
    expect(parseCaptureArgs(['--skip-build', '--only', 'chat,settings'])).toEqual({ only: ['chat', 'settings'], skipBuild: true, live: false });
    expect(parseCaptureArgs(['--only=chat']).only).toEqual(['chat']);
    expect(() => parseCaptureArgs(['--bogus'])).toThrow();
  });

  it('computes the sash drag target', () => {
    expect(sashDragTarget(300, 400, 300, 520)).toEqual({ x: 520, y: 400 });
    expect(sashDragTarget(600, 400, 600, 520)).toEqual({ x: 600, y: 400 });
  });

  it('parses --live and defaults it to off', () => {
    expect(parseCaptureArgs([]).live).toBe(false);
    expect(parseCaptureArgs(['--live', '--only', 'permission', '--skip-build'])).toEqual({ only: ['permission'], skipBuild: true, live: true });
    expect(parseCaptureArgs(['--live', '--', '--only', 'permission'])).toEqual({ only: ['permission'], skipBuild: false, live: true });
  });

  it('skips live steps unless --live is given', () => {
    const steps = [{ name: 'a' }, { name: 'b', live: true }];
    expect(planSteps(steps, [], false)).toEqual({ run: [steps[0]], skipped: [steps[1]] });
    expect(planSteps(steps, [], true)).toEqual({ run: steps, skipped: [] });
    expect(planSteps(steps, ['b'], false)).toEqual({ run: [], skipped: [steps[1]] });
    expect(() => planSteps(steps, ['zzz'], true)).toThrow(/Unknown shot/);
  });

  it('passes the API key only to live launches', () => {
    const base = { ANTHROPIC_API_KEY: 'k' };
    expect(launchEnv(base, layout).ANTHROPIC_API_KEY).toBeUndefined();
    expect(launchEnv(base, layout, true).ANTHROPIC_API_KEY).toBe('k');
  });

  it('builds live settings and finds new paths', () => {
    expect(liveSettings('default')).toEqual({ 'sessionplane.claude.defaultModel': 'haiku', 'sessionplane.defaultPermissionMode': 'default' });
    expect(newPaths(['a', 'b'], ['a', 'b', 'c'])).toEqual(['c']);
    expect(layout.pendingDir).toBe('/tmp/x/out/.pending');
  });
});

describe('page text privacy scan', () => {
  const patterns = pageTextPatterns('/Users/alice', 'alice', 'sk-ant');

  it('passes clean text', () => {
    expect(findPageTextHits(['Sessions', 'todo-cli'], patterns)).toEqual([]);
  });

  it('reports labels, never the matched text, across frames', () => {
    expect(findPageTextHits(['ok', 'cwd /Users/alice/x', 'key sk-ant-123'], patterns)).toEqual(['home path', 'username', 'API key prefix']);
  });

  it('ignores empty needles', () => {
    expect(pageTextPatterns('', 'alice', '')).toHaveLength(1);
  });
});
