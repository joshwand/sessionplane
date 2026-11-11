import { describe, expect, it } from 'vitest';

import { mangleProjectPath, transcriptPathFor } from '../src/store.js';

describe('project path mangling', () => {
  it('replaces every non-alphanumeric character with a dash', () => {
    expect(mangleProjectPath('/Users/dev/Dropbox/documents/_code/vsagent')).toBe(
      '-Users-dev-Dropbox-documents--code-vsagent',
    );
    expect(mangleProjectPath('/Users/test/projects/alpha')).toBe('-Users-test-projects-alpha');
    expect(mangleProjectPath('/tmp/a.b c_d')).toBe('-tmp-a-b-c-d');
  });

  it('builds the transcript path CC will write for a session', () => {
    expect(
      transcriptPathFor('/home/x/.claude', '/Users/test/beta', 'abc-123'),
    ).toBe('/home/x/.claude/projects/-Users-test-beta/abc-123.jsonl');
  });
});
