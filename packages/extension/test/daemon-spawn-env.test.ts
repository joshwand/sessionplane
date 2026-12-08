import { describe, expect, it } from 'vitest';

import { buildDaemonBaseEnv, USE_SYSTEM_CA_ENV } from '../src/daemon-client.js';

describe('buildDaemonBaseEnv', () => {
  it('turns on system certificates by default', () => {
    expect(buildDaemonBaseEnv({ PATH: '/bin' })[USE_SYSTEM_CA_ENV]).toBe('1');
  });

  it.each(['0', '1'])('keeps a host value of %s unchanged', (value) => {
    expect(buildDaemonBaseEnv({ [USE_SYSTEM_CA_ENV]: value })[USE_SYSTEM_CA_ENV]).toBe(value);
  });

  it('still scrubs debugger hooks and runs Electron as Node', () => {
    const env = buildDaemonBaseEnv({ NODE_OPTIONS: '--inspect', VSCODE_INSPECTOR_OPTIONS: 'x' });
    expect(env['NODE_OPTIONS']).toBeUndefined();
    expect(env['VSCODE_INSPECTOR_OPTIONS']).toBeUndefined();
    expect(env['ELECTRON_RUN_AS_NODE']).toBe('1');
  });
});
