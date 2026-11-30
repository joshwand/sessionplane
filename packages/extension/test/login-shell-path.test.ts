import { describe, expect, it } from 'vitest';

import { loginShellPath, recoverLoginShellPath, withAsdfShims } from '../src/login-shell-path.js';

describe('loginShellPath', () => {
  it('takes the marked PATH after shell startup output', () => {
    expect(loginShellPath('welcome\n\u001esessionplane-path:/one:/two\u001f')).toBe('/one:/two');
  });

  it('uses the last marker and rejects malformed values', () => {
    expect(loginShellPath('\u001esessionplane-path:/old\u001fnoise\u001esessionplane-path:/new\u001f')).toBe('/new');
    expect(loginShellPath('no marker')).toBeUndefined();
    expect(loginShellPath('\u001esessionplane-path:/bad\n\u001f')).toBeUndefined();
  });
});

describe('recoverLoginShellPath', () => {
  it('launches an interactive login shell with the scrubbed environment', async () => {
    const env = { PATH: '/gui/bin', SHELL: '/bin/zsh', ELECTRON_RUN_AS_NODE: '1' };
    let seen: { shell: string; args: readonly string[]; env: NodeJS.ProcessEnv } | undefined;
    const result = await recoverLoginShellPath(env, env.SHELL, async (shell, args, childEnv) => {
      seen = { shell, args, env: childEnv };
      return 'startup chatter\u001esessionplane-path:/shell/bin:/gui/bin\u001f';
    });
    expect(result).toEqual({ ...env, PATH: '/shell/bin:/gui/bin' });
    expect(seen?.shell).toBe('/bin/zsh');
    expect(seen?.args[0]).toBe('-ilc');
    expect(seen?.env).toBe(env);
  });

  it('keeps the inherited environment when shell recovery fails', async () => {
    const env = { PATH: '/gui/bin' };
    await expect(recoverLoginShellPath(env, '/bin/zsh', async () => {
      throw new Error('shell profile failed');
    })).resolves.toBe(env);
  });
});

describe('withAsdfShims', () => {
  it('adds installed asdf shims without changing existing PATH precedence', () => {
    const env = { HOME: '/home/dev', PATH: '/usr/local/bin:/usr/bin' };
    const result = withAsdfShims(env, (path) => path === '/home/dev/.asdf/shims');
    expect(result.PATH).toBe('/usr/local/bin:/usr/bin:/home/dev/.asdf/shims');
  });

  it('does not move an existing shim directory', () => {
    const env = { HOME: '/home/dev', PATH: '/custom/bin:/home/dev/.asdf/shims:/usr/bin' };
    expect(withAsdfShims(env, () => true)).toBe(env);
  });

  it('honors ASDF_DATA_DIR and leaves PATH alone when its shims are absent', () => {
    const env = { HOME: '/home/dev', PATH: '/usr/bin' };
    expect(withAsdfShims({ ...env, ASDF_DATA_DIR: '/data/asdf' }, (path) => path === '/data/asdf/shims').PATH)
      .toBe('/usr/bin:/data/asdf/shims');
    expect(withAsdfShims(env, () => false)).toBe(env);
  });
});
