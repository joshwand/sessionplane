import { describe, expect, it } from 'vitest';

import {
  isPermissionMode,
  PERMISSION_MODE_CHOICES,
  PERMISSION_MODES,
} from '../src/types.js';

describe('permission modes', () => {
  it('covers every mode the Agent SDK accepts', () => {
    // The SDK union, from sdk.d.ts in @anthropic-ai/claude-agent-sdk 0.3.226.
    expect([...PERMISSION_MODES].sort()).toEqual(
      ['default', 'acceptEdits', 'bypassPermissions', 'plan', 'dontAsk', 'auto'].sort(),
    );
  });

  it('recognizes the supported modes and rejects anything else', () => {
    for (const mode of PERMISSION_MODES) {
      expect(isPermissionMode(mode)).toBe(true);
    }
    expect(isPermissionMode('dontask')).toBe(false);
    expect(isPermissionMode('someFutureMode')).toBe(false);
    expect(isPermissionMode('')).toBe(false);
  });

  it('offers one picker choice per mode, in the same order', () => {
    expect(PERMISSION_MODE_CHOICES.map((c) => c.value)).toEqual([...PERMISSION_MODES]);
    for (const choice of PERMISSION_MODE_CHOICES) {
      expect(choice.label.length).toBeGreaterThan(0);
      expect(choice.description.length).toBeGreaterThan(0);
    }
  });
});
