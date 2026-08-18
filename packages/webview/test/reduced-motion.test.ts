// The reduced-motion guard is a cascade question, and jsdom evaluates neither
// media queries nor the cascade, so these tests read the stylesheet source
// instead. What they can prove is the structural property the guard depends on:
// a media query adds no cascade weight, so a guard that names selectors is
// beaten by any equal-specificity animation declared later in the file. The
// guard therefore has to match everything, carry !important, and sit last.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

// Vite serves test modules from the package root, so import.meta.url is not a
// file: URL here; the vitest root is packages/webview. Each webview the
// extension hosts loads one of these and only one, so each needs a guard of
// its own: neither stylesheet can still the other's animations.
const STYLESHEETS = ['src/style.css', 'src/sidebar/sidebar.css'] as const;
const GUARD_AT_RULE = '@media (prefers-reduced-motion: reduce)';

/** Source text of the block whose header starts at `start`, braces included. */
function blockAt(source: string, start: number): { body: string; end: number } {
  const open = source.indexOf('{', start);
  expect(open).toBeGreaterThan(-1);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return { body: source.slice(open + 1, i), end: i + 1 };
    }
  }
  throw new Error('unterminated block');
}

function guard(css: string, name: string): { body: string; start: number; end: number } {
  const start = css.indexOf(GUARD_AT_RULE);
  expect(start, `${GUARD_AT_RULE} is missing from ${name}`).toBeGreaterThan(-1);
  expect(css.indexOf(GUARD_AT_RULE, start + 1), 'more than one guard block').toBe(-1);
  const { body, end } = blockAt(css, start);
  return { body, start, end };
}

/** Strips comments, so a mention of "animation" in prose is not a declaration. */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '');
}

describe.each(STYLESHEETS)('reduced-motion guard in %s', (stylesheet) => {
  const css = readFileSync(resolve(process.cwd(), stylesheet), 'utf8');

  it('disables animation on every element rather than a named list', () => {
    const { body } = guard(css, stylesheet);
    const universal = /(^|[,{}])\s*\*\s*(,|\{)/.test(withoutComments(body));
    expect(universal, 'the guard names selectors instead of matching every element').toBe(true);
    expect(/animation:\s*none\s*!important/.test(body)).toBe(true);
  });

  it('is the last block in the stylesheet', () => {
    // A media query carries no cascade weight, so an animation declared after
    // the guard at equal specificity would win. This is what let the header
    // status dot and the live cursor keep animating.
    const { end } = guard(css, stylesheet);
    const trailing = withoutComments(css.slice(end)).trim();
    expect(trailing, 'a rule follows the reduced-motion guard').toBe('');
  });

  it('leaves no animation outside the guard that could outrank it', () => {
    const { body, start, end } = guard(css, stylesheet);
    const outside = withoutComments(css.slice(0, start) + css.slice(end));
    expect(/animation[^;}]*!important/.test(outside)).toBe(false);
    // Every animation the stylesheet declares sits outside the guard, so the
    // universal override is the only thing stilling them.
    expect(/animation:/.test(outside)).toBe(true);
    expect(/animation:\s*none\s*!important/.test(body)).toBe(true);
  });

});

describe('reduced-motion guard in src/style.css', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/style.css'), 'utf8');

  it('keeps the live cursor visible once its blink is stilled', () => {
    const { body } = guard(css, 'src/style.css');
    expect(/\.live-cursor\s*\{[^}]*opacity:\s*1/.test(body)).toBe(true);
  });
});
