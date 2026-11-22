import { describe, expect, it } from 'vitest';

// @ts-expect-error plain .mjs script without type declarations
import { replaceOtherProjectNames, scrubValue } from '../scripts/scrub-fixture.mjs';
// @ts-expect-error plain .mjs script without type declarations
import { parseIdentityRules } from '../scripts/sanitize-identity.mjs';

describe('replaceOtherProjectNames', () => {
  it('replaces the name in mangled project directories', () => {
    expect(replaceOtherProjectNames('~/.claude/projects/-Users-dev-work-fakeproj-two/x.jsonl')).toBe(
      '~/.claude/projects/-Users-dev-work-other-project/x.jsonl',
    );
    expect(replaceOtherProjectNames('"-Users-dev-fakeproj"')).toBe('"-Users-dev-other-project"');
  });

  it('replaces the name in /Users/dev/work paths', () => {
    expect(replaceOtherProjectNames('cd /Users/dev/work/fakeproj/src && ls')).toBe(
      'cd /Users/dev/work/other-project/src && ls',
    );
  });

  it('turns the placeholders project-a and project-b into other-project', () => {
    expect(replaceOtherProjectNames('-Users-dev-work-project-b /Users/dev/work/project-a/x')).toBe(
      '-Users-dev-work-other-project /Users/dev/work/other-project/x',
    );
  });

  it('keeps vsagent and its worktree forms', () => {
    const kept = [
      '-Users-dev-work-vsagent',
      '-Users-dev-work-vsagent--claude-worktrees-agent-abc',
      '-Users-dev-work-vsagent-extra',
      '/Users/dev/work/vsagent/packages',
      '/Users/dev/work/vsagent-wt/packages',
      '/Users/dev/work/vsagent--claude-worktrees-agent-abc',
      '-Users-dev-work-other-project',
      '/Users/dev/work',
    ].join(' ');
    expect(replaceOtherProjectNames(kept)).toBe(kept);
  });

  it('does not treat a lookalike prefix as vsagent', () => {
    expect(replaceOtherProjectNames('/Users/dev/work/vsagentish /Users/dev/work/notvsagent')).toBe(
      '/Users/dev/work/other-project /Users/dev/work/other-project',
    );
  });

  it('runs before truncation, so a cut-off name never survives', () => {
    const rules = parseIdentityRules('regex:/Users/fakeowner==>/Users/dev\n');
    const value = `${'x'.repeat(140)} /Users/fakeowner/work/fakeprojectname/src`;
    const out = scrubValue(value, undefined, rules);
    expect(out).toContain('[scrubbed len=');
    expect(out).not.toContain('fakeproject');
    expect(out).not.toContain('/Users/dev/work/f');
  });
});
