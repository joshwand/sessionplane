import { describe, expect, it } from 'vitest';

import { listCommands } from '../src/commands.js';

describe('listCommands', () => {
  it('lists the implemented native commands for Codex', async () => {
    await expect(listCommands('/nonexistent', undefined, 'codex')).resolves.toEqual([
      { name: 'compact', description: 'Compact the conversation context', source: 'builtin' },
      { name: 'rename', description: 'Rename the conversation', source: 'builtin' },
    ]);
  });

  it('keeps the Claude built-in list when no provider is supplied', async () => {
    await expect(listCommands('/nonexistent')).resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'compact' }),
      expect.objectContaining({ name: 'clear' }),
    ]));
  });
});
