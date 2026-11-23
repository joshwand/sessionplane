import { describe, expect, it } from 'vitest';

// @ts-expect-error plain .mjs script without type declarations
import { scrubMetaText, scrubValue } from '../scripts/scrub-fixture.mjs';
// @ts-expect-error plain .mjs script without type declarations
import { parseIdentityRules } from '../scripts/sanitize-identity.mjs';

// Built at runtime so the literal never appears in source, where history scrubbing rewrites addresses.
const FAKE_EMAIL = ['pat', 'acme.test'].join('@');

const rules = parseIdentityRules('literal:Acme Widgets==>Project A\nregex:[a-z]+@acme\\.test==>user@example.invalid\n');

describe('scrubMetaText', () => {
  it('keeps structural fields and sanitizes and truncates free text', () => {
    const long = 'Investigate Acme Widgets billing '.repeat(20);
    const input = {
      agentType: 'Explore',
      toolUseId: 'toolu_01ABC',
      model: 'sonnet',
      spawnDepth: 1,
      permissionMode: 'acceptEdits',
      description: `Ask ${FAKE_EMAIL} about Acme Widgets`,
      note: long,
    };
    const out = JSON.parse(scrubMetaText(JSON.stringify(input), rules));
    expect(out.agentType).toBe('Explore');
    expect(out.toolUseId).toBe('toolu_01ABC');
    expect(out.model).toBe('sonnet');
    expect(out.spawnDepth).toBe(1);
    expect(out.permissionMode).toBe('acceptEdits');
    expect(out.description).toBe('Ask user@example.invalid about Project A');
    expect(out.note).toContain('[scrubbed len=');
    expect(out.note.length).toBeLessThan(long.length);
    expect(JSON.stringify(out)).not.toMatch(/acme/i);
  });
});

describe('scrubValue ordering', () => {
  it('sanitizes identity text in the full string before truncating', () => {
    const pathRules = parseIdentityRules('regex:/Users/fakeowner==>/Users/dev\nregex:-Users-fakeowner==>-Users-dev\n');
    const prefix = 'x'.repeat(150);
    const value = `${prefix}/Users/fakeowner/project and -Users-fakeowner-project`;
    // Truncation at 160 would cut the path to "/Users/f" if truncating first.
    const out = scrubValue(value, 'note', pathRules) as string;
    expect(out).toContain('/Users/dev');
    expect(out).not.toMatch(/\/Users\/f(?!akeowner)(?!ake)/);
    expect(out).not.toContain('fakeowner');
    const content = scrubValue(`${'y'.repeat(40)}-Users-fakeowner-proj`, 'text', pathRules) as string;
    expect(content).not.toMatch(/-Users-f/);
  });
});
