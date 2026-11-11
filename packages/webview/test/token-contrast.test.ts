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
 * themes. Read out of the installed VS Code rather than remembered: the theme
 * JSON at
 * `Visual Studio Code.app/Contents/Resources/app/extensions/theme-defaults/themes/`
 * with its include chain applied (dark_modern -> dark_plus -> dark_vs, and the
 * light equivalents), and, for the colours no theme in that chain names, the
 * registry defaults compiled into `out/vs/workbench/workbench.desktop.main.js`.
 *
 * The chart hues are all registry defaults — neither theme overrides one — and
 * most of them are aliases rather than literals:
 *   charts.red    = editorError.foreground    dark #F14C4C  light #E51400
 *   charts.blue   = editorInfo.foreground     dark #59a4f9  light #0063d3
 *   charts.yellow = editorWarning.foreground  dark #CCA700  light #BF8803
 *   charts.orange = minimap.findMatchHighlight
 *                 = editor.findMatchHighlightBackground  #EA5C0055 in both
 *   charts.green  = literal                   dark #89D185  light #388A34
 *   charts.purple = literal                   dark #B180D7  light #652D90
 * charts.orange carrying an alpha channel is the whole reason B9's orange badge
 * measured as badly as it did; see --va-accent-orange in tokens.css.
 */
interface Theme {
  name: string;
  /** What the sidebar draws on, which is what its text has to clear. */
  background: string;
  /**
   * Every surface a token measured here is actually drawn on. The faint tier
   * appears in both webviews, and the side bar and the editor are not the same
   * colour, so a token that clears the floor on one has not been shown to clear
   * it on the other.
   */
  backgrounds: Record<string, string>;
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
  backgrounds: { 'side bar': '#181818', editor: '#1F1F1F' },
  bodyClass: 'body.vscode-dark',
  vars: {
    '--vscode-foreground': '#CCCCCC',
    '--vscode-editor-foreground': '#CCCCCC',
    '--vscode-descriptionForeground': '#9D9D9D',
    '--vscode-editor-background': '#1F1F1F',
    '--vscode-sideBar-background': '#181818',
    '--vscode-input-background': '#313131',
    '--vscode-charts-green': '#89D185',
    '--vscode-charts-blue': '#59a4f9',
    '--vscode-charts-yellow': '#CCA700',
    '--vscode-charts-red': '#F14C4C',
    '--vscode-charts-purple': '#B180D7',
    '--vscode-charts-orange': '#EA5C0055',
  },
};

const LIGHT_MODERN: Theme = {
  name: 'Light Modern',
  background: '#F8F8F8',
  backgrounds: { 'side bar': '#F8F8F8', editor: '#FFFFFF' },
  bodyClass: 'body.vscode-light',
  vars: {
    '--vscode-foreground': '#3B3B3B',
    '--vscode-editor-foreground': '#3B3B3B',
    '--vscode-descriptionForeground': '#3B3B3B',
    '--vscode-editor-background': '#FFFFFF',
    '--vscode-sideBar-background': '#F8F8F8',
    '--vscode-input-background': '#FFFFFF',
    '--vscode-charts-green': '#388A34',
    '--vscode-charts-blue': '#0063d3',
    '--vscode-charts-yellow': '#BF8803',
    '--vscode-charts-red': '#E51400',
    '--vscode-charts-purple': '#652D90',
    '--vscode-charts-orange': '#EA5C0055',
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
 * theme's own body-class block redefines laid over them.
 */
function tokenValues(theme: Theme): Map<string, string> {
  return new Map([...ROOT_TOKENS, ...declarations(theme.bodyClass, false)]);
}

/** Straight (non-premultiplied) sRGB, 0-255 channels and 0-1 alpha. */
interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** Splits a function's arguments on top-level commas only. */
function args(inner: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i += 1) {
    const c = inner[i];
    if (c === '(') depth += 1;
    else if (c === ')') depth -= 1;
    else if (c === ',' && depth === 0) {
      out.push(inner.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(inner.slice(start).trim());
  return out;
}

/** The body of the outermost `name(...)` call in `raw`, or undefined. */
function callBody(raw: string, name: string): string | undefined {
  if (!raw.startsWith(`${name}(`)) return undefined;
  return raw.slice(name.length + 1, raw.lastIndexOf(')'));
}

function parseHex(hex: string): Rgba {
  const h = hex.slice(1);
  const [r, g, b] = [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16));
  const a = h.length === 8 ? Number.parseInt(h.slice(6, 8), 16) / 255 : 1;
  return { r, g, b, a };
}

/**
 * `color-mix(in srgb, A p%, B)` as the spec defines it: the two colours are
 * mixed premultiplied by their own alpha, and the result carries the mixed
 * alpha. Only the single-percentage form the token layer uses is accepted.
 */
function mix(a: Rgba, b: Rgba, p: number): Rgba {
  const alpha = p * a.a + (1 - p) * b.a;
  if (alpha === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const channelOf = (key: 'r' | 'g' | 'b'): number =>
    (p * a[key] * a.a + (1 - p) * b[key] * b.a) / alpha;
  return { r: channelOf('r'), g: channelOf('g'), b: channelOf('b'), a: alpha };
}

/** Paints a colour onto an opaque background. */
function flatten(c: Rgba, background: Rgba): Rgba {
  const channelOf = (key: 'r' | 'g' | 'b'): number => c[key] * c.a + background[key] * (1 - c.a);
  return { r: channelOf('r'), g: channelOf('g'), b: channelOf('b'), a: 1 };
}

function toHex(c: Rgba): string {
  const byte = (v: number): string =>
    Math.round(Math.max(0, Math.min(255, v)))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${byte(c.r)}${byte(c.g)}${byte(c.b)}`;
}

/**
 * The colour a token value denotes under a theme, alpha included and nothing
 * flattened yet. Handles the four forms the token layer actually uses: a hex
 * literal, `transparent`, a `var()` chain with or without a fallback, a
 * single-percentage `color-mix(in srgb, ...)`, and the `rgb(from ... r g b)`
 * that strips a theme colour's alpha. Anything else fails loudly rather than
 * being approximated.
 */
function parseColor(raw: string, theme: Theme, seen: Set<string>): Rgba {
  const value = raw.trim();
  if (value === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  if (/^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)) return parseHex(value);

  const varBody = callBody(value, 'var');
  if (varBody !== undefined) {
    const [target, ...fallback] = args(varBody);
    if (target.startsWith('--vscode-')) {
      const themed = theme.vars[target];
      if (themed !== undefined) return parseHex(themed);
      expect(fallback.length, `${theme.name} defines no ${target} and the value has no fallback`)
        .toBeGreaterThan(0);
      return parseColor(fallback.join(', '), theme, seen);
    }
    return resolveColor(target, theme, seen);
  }

  const mixBody = callBody(value, 'color-mix');
  if (mixBody !== undefined) {
    const parts = args(mixBody);
    expect(parts[0], `only "in srgb" mixes are measured here: ${value}`).toBe('in srgb');
    expect(parts.length, `unsupported color-mix arity: ${value}`).toBe(3);
    const first = parts[1].match(/^(.*)\s+([\d.]+)%$/);
    expect(first, `color-mix needs a percentage on its first colour: ${value}`).not.toBeNull();
    const [, colour, percent] = first as RegExpMatchArray;
    return mix(
      parseColor(colour, theme, seen),
      parseColor(parts[2], theme, seen),
      Number.parseFloat(percent) / 100,
    );
  }

  const rgbBody = callBody(value, 'rgb');
  if (rgbBody !== undefined) {
    const relative = rgbBody.match(/^from\s+(.*)\s+r\s+g\s+b$/);
    expect(relative, `only "rgb(from <colour> r g b)" is measured here: ${value}`).not.toBeNull();
    const source = parseColor((relative as RegExpMatchArray)[1], theme, seen);
    return { ...source, a: 1 };
  }

  expect.fail(`cannot resolve colour value: ${value}`);
}

/** The colour a --va-* token denotes under a theme, alpha included. */
function resolveColor(name: string, theme: Theme, seen = new Set<string>()): Rgba {
  expect(seen.has(name), `token cycle at ${name}`).toBe(false);
  const next = new Set(seen).add(name);
  const value = tokenValues(theme).get(name);
  expect(value, `${name} is not declared in tokens.css`).toBeDefined();
  return parseColor(value as string, theme, next);
}

/**
 * The opaque hex a token ends up drawing as, once whatever transparency it
 * carries has been painted onto the surface behind it.
 */
function resolveToken(name: string, theme: Theme, background = theme.background): string {
  return toHex(flatten(resolveColor(name, theme), parseHex(background)));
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
    { token: '--va-dot-idle', floor: AA_NON_TEXT },
    { token: '--va-done-muted', floor: AA_TEXT },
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
    // --va-text-faint under both body classes, and a resolver reading only
    // :root would report the high-contrast fallback for every theme.
    for (const theme of [DARK_MODERN, LIGHT_MODERN]) {
      const overridden = tokenValues(theme).get('--va-text-faint');
      expect(overridden, `${theme.name} does not override --va-text-faint`).toBeDefined();
      expect(overridden).not.toBe(ROOT_TOKENS.get('--va-text-faint'));
    }
    // The :root value is the fallback a high-contrast theme (or an unclassed
    // host) keeps: no separate faint tier, but nothing under the floor either.
    expect(ROOT_TOKENS.get('--va-text-faint')).toBe('var(--va-text-muted)');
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

  it('keeps B46 token counts on the muted tier rather than the faint one', () => {
    // The point of the tier choice, pinned so a later tidy cannot "simplify"
    // the token figure onto the same faint tier as the detail line beside it.
    expect(ROOT_TOKENS.get('--va-task-tokens')).toBe('var(--va-text-muted)');
    expect(ROOT_TOKENS.get('--va-task-tokens')).not.toContain('faint');
    expect(ROOT_TOKENS.get('--va-task-detail')).toBe('var(--va-text-faint)');
    // The faint tier stays a fade of the muted one rather than a grey of its
    // own, on every theme family that gets a block.
    for (const theme of [DARK_MODERN, LIGHT_MODERN]) {
      expect(tokenValues(theme).get('--va-text-faint')).toContain('color-mix');
      expect(tokenValues(theme).get('--va-task-tokens')).toBe('var(--va-text-muted)');
    }
  });

  it('keeps done out of green, which is what read as unread', () => {
    // Not a contrast question — the green it replaced passed AA too. Green now
    // means added lines and nothing else, so a done row must not resolve to the
    // chart green either directly or through the accent it is named by. The
    // dot is now the idle token (done draws as a hollow ring, not a fill),
    // but it is the same muted grey done's fill used to be, so the check
    // still guards the colour that was pulled out of green.
    for (const theme of [DARK_MODERN, LIGHT_MODERN]) {
      for (const token of ['--va-status-done-text', '--va-dot-idle'] as const) {
        expect(resolveToken(token, theme).toLowerCase()).not.toBe(
          theme.vars['--vscode-charts-green'].toLowerCase(),
        );
      }
    }
    expect(ROOT_TOKENS.get('--va-status-done-text')).not.toContain('green');
    expect(ROOT_TOKENS.get('--va-dot-idle')).not.toContain('green');
    // The diff colours keep it: that is where green still means something.
    expect(ROOT_TOKENS.get('--va-add')).toContain('gitDecoration-addedResourceForeground');
  });
});

// ---------------------------------------------------------------------------
// B49 — the faint text tier
// ---------------------------------------------------------------------------

describe('B49: the faint text tier clears AA on both default themes', () => {
  /**
   * Everything drawn in the faint tier is small text, so all of it answers to
   * the 4.5:1 floor rather than the 3:1 one. --va-status-idle-text and
   * --va-activity-text are the two B49 names by hand; --va-task-detail is the
   * third alias of the same tier.
   */
  const FAINT_TIER = [
    '--va-text-faint',
    '--va-status-idle-text',
    '--va-activity-text',
    '--va-task-detail',
  ] as const;

  for (const theme of [DARK_MODERN, LIGHT_MODERN]) {
    for (const [surface, background] of Object.entries(theme.backgrounds)) {
      for (const token of FAINT_TIER) {
        it(`${token} clears ${AA_TEXT}:1 on ${theme.name}'s ${surface}`, () => {
          const drawn = resolveToken(token, theme, background);
          const ratio = contrast(drawn, background);
          expect(
            ratio,
            `${token} draws ${drawn} on ${background} (${theme.name} ${surface}) = ${ratio.toFixed(2)}:1`,
          ).toBeGreaterThanOrEqual(AA_TEXT);
        });
      }
    }
  }

  it('measures the exact ratios B49 was fixed to', () => {
    // Dark Modern: the 65% fade B49 measured at 3.48:1 is now 85%.
    expect(resolveToken('--va-text-faint', DARK_MODERN, '#181818')).toBe('#898989');
    expect(contrast('#898989', '#181818')).toBeCloseTo(5.08, 2);
    expect(resolveToken('--va-text-faint', DARK_MODERN, '#1F1F1F')).toBe('#8A8A8A');
    expect(contrast('#8A8A8A', '#1F1F1F')).toBeCloseTo(4.77, 2);
    // Light Modern, which used to have no faint tier at all: a 75% fade.
    expect(resolveToken('--va-text-faint', LIGHT_MODERN, '#F8F8F8')).toBe('#6A6A6A');
    expect(contrast('#6A6A6A', '#F8F8F8')).toBeCloseTo(5.09, 2);
    expect(resolveToken('--va-text-faint', LIGHT_MODERN, '#FFFFFF')).toBe('#6C6C6C');
    expect(contrast('#6C6C6C', '#FFFFFF')).toBeCloseTo(5.25, 2);
  });

  it('keeps faint a visible tier below muted on both themes', () => {
    // The spec's three-tier hierarchy: strong, muted, faint. A fix that cleared
    // AA by collapsing faint onto muted would pass every floor above and still
    // break the design, so the gap is asserted rather than assumed.
    for (const theme of [DARK_MODERN, LIGHT_MODERN]) {
      const bg = theme.background;
      const muted = contrast(resolveToken('--va-text-muted', theme, bg), bg);
      const faint = contrast(resolveToken('--va-text-faint', theme, bg), bg);
      expect(
        muted - faint,
        `${theme.name}: muted ${muted.toFixed(2)}:1 vs faint ${faint.toFixed(2)}:1`,
      ).toBeGreaterThanOrEqual(1);
      // And faint fades toward the surface rather than away from it.
      expect(faint).toBeLessThan(muted);
    }
  });

  it('leaves high-contrast hosts on the full muted tier', () => {
    // No body class means no faint mix: an unmeasured theme family gets the
    // safe value, not a fade chosen for Dark Modern's headroom.
    expect(ROOT_TOKENS.get('--va-text-faint')).toBe('var(--va-text-muted)');
  });
});

// ---------------------------------------------------------------------------
// B9 — the settings panel's source badges
// ---------------------------------------------------------------------------

const STYLE = readFileSync(resolve(process.cwd(), 'src/style.css'), 'utf8');

/*
 * OPEN, and wider than B9 was written to cover: these badges clear the floor on
 * the two Modern themes measured below, and do NOT clear it on Dark+ or Light+,
 * which VS Code also bundles. Both fall short for the same reason — the pair is
 * anchored on two theme colours those themes leave at the registry default:
 *
 *   Dark+ / Dark VS   input.background #3C3C3C (Dark Modern overrides it to
 *                     #313131), so the tinted badge sits on a lighter panel:
 *                     red 4.06, orange 4.14, purple 4.44.
 *   Light+ / Light VS foreground #616161 (Light Modern overrides it to #3B3B3B),
 *                     so --va-text-strong is a mid grey and the badge label
 *                     mixes toward it: yellow 4.04, orange 4.35. Note those
 *                     themes put editor.foreground at #000000, so the strong
 *                     anchor exists, just not under the name this token uses.
 *
 * It is still a large improvement on all four — Light+ yellow goes 3.12 -> 4.04
 * — so this is an unfinished fix, not a regression.
 *
 * The obvious lever is cheaper than it looks and is left for the maintainer rather than
 * taken here, because it moves the whole palette: 30% accent / 8% tint clears
 * all six hues on all six bundled themes, worst case 4.64:1. It costs hue
 * separation but does not destroy it — the closest pair of label colours goes
 * from dE76 18.7 (Dark Modern blue/purple at 45%) to 12.9, still above the ~10
 * where two colours stop reading as different. The reason to ask rather than
 * apply is that 45% was picked to sit near the SUB badge's 55% house shape, so
 * this is a design call. Do not re-tune these percentages to make a number move.
 */
describe('B9: settings source badges', () => {
  /** The six sources, in the order the settings panel lists them. */
  const SOURCES = ['user', 'project', 'local', 'flag', 'managed', 'override'] as const;

  for (const theme of [DARK_MODERN, LIGHT_MODERN]) {
    for (const source of SOURCES) {
      it(`the ${source} badge clears ${AA_TEXT}:1 on ${theme.name}`, () => {
        // The badge paints its own background over the settings panel, and its
        // label sits on that, so the panel surface is where the stack bottoms
        // out rather than the theme's editor background.
        const panel = resolveToken('--va-surface-inset', theme);
        const background = resolveToken(`--va-source-${source}-bg`, theme, panel);
        const foreground = resolveToken(`--va-source-${source}-fg`, theme, background);
        const ratio = contrast(foreground, background);
        expect(
          ratio,
          `${source} badge on ${theme.name}: ${foreground} on ${background} = ${ratio.toFixed(2)}:1`,
        ).toBeGreaterThanOrEqual(AA_TEXT);
      });
    }
  }

  it('measures the ratios B9 was fixed to', () => {
    // Recorded so a palette change cannot move one of these without saying so.
    //
    // The old scheme, for comparison, was --va-surface-base text on the accent
    // at full strength. Re-measured against VS Code 1.134.0 by putting each old
    // value back one at a time:
    //   Light Modern  yellow 3.12  green 4.33  orange 1.51  blue 5.64  red 4.74  purple 9.01
    //   Dark Modern   yellow 7.14  green 9.04  orange 1.89  blue 6.36  red 4.61  purple 5.45
    // Only yellow, green and orange were ever under the floor; blue, red and
    // purple are folded in for one shape across the six rather than to fix a
    // failure.
    //
    // Two of those disagree with the figures B9 recorded on 2026-08-15 (orange
    // 2.94:1, blue 3.07:1). They are not arithmetic slips: 2.94:1 is white on
    // #D18616 and 3.07:1 is white on #3794FF, the chart-palette literals VS Code
    // has since retired. charts.orange now aliases a find-match wash and blue is
    // #0063d3 on light. Trust the numbers above over the backlog's.
    const measured = (theme: Theme, source: string): number => {
      const panel = resolveToken('--va-surface-inset', theme);
      const bg = resolveToken(`--va-source-${source}-bg`, theme, panel);
      return contrast(resolveToken(`--va-source-${source}-fg`, theme, bg), bg);
    };
    expect(measured(DARK_MODERN, 'user')).toBeCloseTo(5.31, 2);
    expect(measured(DARK_MODERN, 'project')).toBeCloseTo(5.87, 2);
    expect(measured(DARK_MODERN, 'local')).toBeCloseTo(5.19, 2);
    expect(measured(DARK_MODERN, 'flag')).toBeCloseTo(4.83, 2);
    expect(measured(DARK_MODERN, 'managed')).toBeCloseTo(4.74, 2);
    expect(measured(DARK_MODERN, 'override')).toBeCloseTo(5.48, 2);
    expect(measured(LIGHT_MODERN, 'user')).toBeCloseTo(7.22, 2);
    expect(measured(LIGHT_MODERN, 'project')).toBeCloseTo(6.31, 2);
    expect(measured(LIGHT_MODERN, 'local')).toBeCloseTo(8.58, 2);
    expect(measured(LIGHT_MODERN, 'flag')).toBeCloseTo(5.87, 2);
    expect(measured(LIGHT_MODERN, 'managed')).toBeCloseTo(7.21, 2);
    expect(measured(LIGHT_MODERN, 'override')).toBeCloseTo(5.49, 2);
  });

  it('draws each badge from its own token pair rather than a raw accent', () => {
    // The tokens are only a fix if the rules use them, so this reads the
    // stylesheet the panel actually ships.
    const rules = STYLE.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const source of SOURCES) {
      const open = rules.indexOf(`.settings-source-${source} {`);
      expect(open, `no .settings-source-${source} rule in style.css`).toBeGreaterThan(-1);
      const body = rules.slice(open, rules.indexOf('\n}', open));
      expect(body).toContain(`color: var(--va-source-${source}-fg);`);
      expect(body).toContain(`background: var(--va-source-${source}-bg);`);
      // The old shape, which is the defect: surface-coloured text on a fill.
      expect(body).not.toContain('--va-surface-base');
    }
  });

  it('keeps the orange accent opaque', () => {
    // charts.orange aliases editor.findMatchHighlightBackground, which carries
    // a 0x55 alpha. Left as given, the flag badge is a third of an orange over
    // whatever is behind it and measures 1.51:1 on Light Modern.
    expect(ROOT_TOKENS.get('--va-accent-orange')).toBe(
      'rgb(from var(--vscode-charts-orange) r g b)',
    );
    for (const theme of [DARK_MODERN, LIGHT_MODERN]) {
      expect(theme.vars['--vscode-charts-orange']).toHaveLength(9);
      expect(resolveColor('--va-accent-orange', theme).a).toBe(1);
    }
  });
});
