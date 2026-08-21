// What the status colours actually measure against the two themes almost every
// user is on. The tokens are named in VS Code's own theme variables, so nothing
// in the stylesheet says what colour a rule ends up drawing; this resolves the
// var chain against the values VS Code's bundled Dark Modern and Light Modern
// themes supply and puts a WCAG ratio on the result.
//
// It covers the colours B35 moved and the ones it deliberately left alone, so a
// later palette change cannot quietly drop one of them under the floor.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const TOKENS = readFileSync(resolve(process.cwd(), 'src/tokens.css'), 'utf8');

/**
 * The VS Code theme variables these tokens resolve to, in the two default
 * themes. Taken from the bundled theme definitions — dark_modern.json and
 * light_modern.json with their include chains applied — rather than guessed:
 * Dark Modern sets foreground and descriptionForeground to #CCCCCC and #9D9D9D
 * over a #181818 side bar; Light Modern sets both to #3B3B3B over #F8F8F8.
 */
interface Theme {
  name: string;
  /** What the sidebar draws on, which is what its text has to clear. */
  background: string;
  vars: Record<string, string>;
  /**
   * The body class VS Code stamps for this theme family. The token layer
   * redefines some tokens under `body.vscode-dark`, and a resolver that read
   * only `:root` would measure the value the dark themes never use.
   */
  bodyClass: string;
}

const DARK_MODERN: Theme = {
  name: 'Dark Modern',
  background: '#181818',
  bodyClass: 'body.vscode-dark',
  vars: {
    '--vscode-foreground': '#CCCCCC',
    '--vscode-editor-foreground': '#CCCCCC',
    '--vscode-descriptionForeground': '#9D9D9D',
    '--vscode-charts-green': '#89D185',
  },
};

const LIGHT_MODERN: Theme = {
  name: 'Light Modern',
  background: '#F8F8F8',
  bodyClass: 'body.vscode-light',
  vars: {
    '--vscode-foreground': '#3B3B3B',
    '--vscode-editor-foreground': '#3B3B3B',
    '--vscode-descriptionForeground': '#3B3B3B',
    '--vscode-charts-green': '#388A34',
  },
};

/** AA for normal-size text, and the non-text floor a dot or a glyph answers to. */
const AA_TEXT = 4.5;
const AA_NON_TEXT = 3;

const SOURCE = TOKENS.replace(/\/\*[\s\S]*?\*\//g, '');

/** The --va-* declarations of one block of the token layer, by its selector. */
function declarations(selector: string, required: boolean): Map<string, string> {
  const open = SOURCE.indexOf(`${selector} {`);
  const map = new Map<string, string>();
  if (open === -1) {
    expect(required, `no ${selector} block in tokens.css`).toBe(false);
    return map;
  }
  const body = SOURCE.slice(open, SOURCE.indexOf('\n}', open));
  for (const [, name, value] of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
    map.set(name, value.trim());
  }
  return map;
}

const ROOT_TOKENS = declarations(':root', true);

/**
 * The token values in force for a theme: the :root defaults, with whatever the
 * theme's own body-class block redefines laid over them. A light theme has no
 * such block today, which the resolver treats as an empty overlay rather than
 * as a missing one.
 */
function tokenValues(theme: Theme): Map<string, string> {
  return new Map([...ROOT_TOKENS, ...declarations(theme.bodyClass, false)]);
}

/**
 * The hex a token resolves to under a theme.
 *
 * Only plain `var()` chains, with or without a fallback, are followed. A token
 * built with color-mix has no single value to measure this way and is rejected
 * rather than approximated — if one of these tokens grows a mix, the test says
 * so instead of quietly measuring the wrong colour.
 */
function resolveToken(name: string, theme: Theme, seen = new Set<string>()): string {
  expect(seen.has(name), `token cycle at ${name}`).toBe(false);
  seen.add(name);
  const value = tokenValues(theme).get(name);
  expect(value, `${name} is not declared in tokens.css`).toBeDefined();
  const raw = value as string;
  if (/^#[0-9a-f]{6}$/i.test(raw)) return raw;
  expect(raw.startsWith('var('), `${name} is not a plain var chain: ${raw}`).toBe(true);
  const inner = raw.slice('var('.length, raw.lastIndexOf(')'));
  const [target, ...fallback] = inner.split(',').map((part) => part.trim());
  if (target.startsWith('--vscode-')) {
    const themed = theme.vars[target];
    if (themed !== undefined) return themed;
    expect(fallback.length, `${theme.name} defines no ${target} and the token has no fallback`)
      .toBeGreaterThan(0);
    const next = fallback.join(', ');
    expect(next.startsWith('var(--va-'), `unresolvable fallback for ${name}: ${next}`).toBe(true);
    return resolveToken(next.slice('var('.length, next.lastIndexOf(')')).trim(), theme, seen);
  }
  return resolveToken(target, theme, seen);
}

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => channel(Number.parseInt(h.slice(i, i + 2), 16)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.x contrast ratio, which is symmetric in its two colours. */
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('status colours against the default themes', () => {
  const cases = [
    { token: '--va-status-done-text', floor: AA_TEXT },
    { token: '--va-dot-done', floor: AA_NON_TEXT },
    { token: '--va-text', floor: AA_TEXT },
    { token: '--va-text-muted', floor: AA_TEXT },
    // B46's token figure on a task row. It is small text, so it answers to the
    // text floor; B49 is why it is not on --va-text-faint like the detail line
    // beside it.
    { token: '--va-task-tokens', floor: AA_TEXT },
  ] as const;

  for (const theme of [DARK_MODERN, LIGHT_MODERN]) {
    for (const { token, floor } of cases) {
      it(`${token} clears ${floor}:1 on ${theme.name}`, () => {
        const ratio = contrast(resolveToken(token, theme), theme.background);
        expect(ratio, `${token} on ${theme.name} measured ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(
          floor,
        );
      });
    }
  }

  it('measures a dark theme through its body-class overrides, not the :root defaults', () => {
    // Proof the overlay is live rather than dead code: tokens.css redefines
    // --va-text-faint under body.vscode-dark, and a resolver reading only
    // :root would report the light default for a dark theme.
    const overridden = tokenValues(DARK_MODERN).get('--va-text-faint');
    expect(overridden).toBeDefined();
    expect(overridden).not.toBe(ROOT_TOKENS.get('--va-text-faint'));
    // A light theme has no block of its own, so it keeps the defaults.
    expect(tokenValues(LIGHT_MODERN).get('--va-text-faint')).toBe(
      ROOT_TOKENS.get('--va-text-faint'),
    );
  });

  it('measures the ratios B35 was decided on', () => {
    // The numbers in the spec amendment, pinned so the amendment and the code
    // cannot drift apart without this failing.
    expect(contrast(resolveToken('--va-status-done-text', DARK_MODERN), '#181818')).toBeCloseTo(
      6.55,
      2,
    );
    expect(contrast(resolveToken('--va-status-done-text', LIGHT_MODERN), '#F8F8F8')).toBeCloseTo(
      10.55,
      2,
    );
  });

  it('keeps B46 token counts off the tier B49 says fails AA', () => {
    // The point of the tier choice, pinned so a later tidy cannot "simplify"
    // the token figure onto the same faint tier as the detail line beside it.
    // B49: --va-text-faint measures 3.48:1 on dark themes, under the AA floor,
    // and the detail line the figure used to sit inside is on it.
    expect(ROOT_TOKENS.get('--va-task-tokens')).toBe('var(--va-text-muted)');
    expect(ROOT_TOKENS.get('--va-task-tokens')).not.toContain('faint');
    expect(ROOT_TOKENS.get('--va-task-detail')).toBe('var(--va-text-faint)');
    // On the dark themes that faint tier is a color-mix the resolver rightly
    // refuses to approximate; what this pins is that the token the number is
    // on is not the one it mixes down to.
    expect(tokenValues(DARK_MODERN).get('--va-text-faint')).toContain('color-mix');
    expect(tokenValues(DARK_MODERN).get('--va-task-tokens')).toBe('var(--va-text-muted)');
  });

  it('keeps done out of green, which is what read as unread', () => {
    // Not a contrast question — the green it replaced passed AA too. Green now
    // means added lines and nothing else, so a done row must not resolve to the
    // chart green either directly or through the accent it is named by.
    for (const theme of [DARK_MODERN, LIGHT_MODERN]) {
      for (const token of ['--va-status-done-text', '--va-dot-done'] as const) {
        expect(resolveToken(token, theme).toLowerCase()).not.toBe(
          theme.vars['--vscode-charts-green'].toLowerCase(),
        );
      }
    }
    expect(ROOT_TOKENS.get('--va-status-done-text')).not.toContain('green');
    expect(ROOT_TOKENS.get('--va-dot-done')).not.toContain('green');
    // The diff colours keep it: that is where green still means something.
    expect(ROOT_TOKENS.get('--va-add')).toContain('gitDecoration-addedResourceForeground');
  });
});
