// B24: a long line inside the blue subagent lane was unreadable because every
// row ellipsized its own single line, so the text ended inside the row's own
// box and no amount of scrolling reached it. The lane itself takes the
// transcript's available width; long rows scroll within it.
//
// The fix has two halves and each is tested where it lives. The scrolling half
// is pure cascade, and jsdom evaluates neither the cascade nor layout, so it
// is read off the stylesheet source the way the reduced-motion guard is. The
// other half — the full argument text on the row's title, for a line longer
// than the row's own character cap — is a rendered attribute and is asserted
// against the DOM.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { ChatItem } from '@sessionplane/protocol';

import { ChatItemView } from '../src/blocks.js';
import { SUMMARY_ARG_MAX } from '../src/toolText.js';

const css = readFileSync(resolve(process.cwd(), 'src/style.css'), 'utf8');

/** Body of the first rule whose selector list matches, comments stripped. */
function rule(selector: string): string {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(^|})\\s*${escaped}\\s*\\{([^}]*)\\}`, 'm').exec(source);
  expect(match, `no rule for ${selector}`).not.toBeNull();
  return (match as RegExpExecArray)[2] as string;
}

describe('the subagent lane scrolls sideways (B24)', () => {
  it('gives the lane panel a scroller on both axes', () => {
    // overflow-y alone already computes overflow-x to auto, but it says the
    // sideways scroll is incidental. It is the point of this container.
    const body = rule('.subagent-scroll');
    expect(/overflow:\s*auto/.test(body)).toBe(true);
  });

  it('lets a row inside the lane take the width of its content', () => {
    // Without this the row clips itself and the scroller has nothing to reach:
    // the overflow never leaves the row's own box.
    const body = rule('.subagent-scroll details.item > summary');
    expect(/width:\s*max-content/.test(body)).toBe(true);
    expect(/min-width:\s*100%/.test(body)).toBe(true);
    expect(/overflow:\s*visible/.test(body)).toBe(true);
    expect(/text-overflow:\s*clip/.test(body)).toBe(true);
  });

  it('keeps lane rows on one line rather than wrapping them', () => {
    // The choice the fix makes: scroll, do not wrap. A wrapped row would break
    // the column alignment the lane is read by. The nowrap comes from
    // `details.item > summary`, and nothing under .subagent-scroll undoes it.
    const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const laneRules = source.match(/\.subagent-scroll[^{]*\{[^}]*\}/g) ?? [];
    expect(laneRules.length).toBeGreaterThan(0);
    for (const laneRule of laneRules) {
      expect(/white-space:\s*(normal|pre-wrap|pre-line)/.test(laneRule)).toBe(false);
    }
  });

  it('stops the row argument from shrinking below its own text', () => {
    const body = rule('.subagent-scroll .tool-arg');
    expect(/flex:\s*none/.test(body)).toBe(true);
    expect(/overflow:\s*visible/.test(body)).toBe(true);
  });

  it('does not impose a width cap on any subagent lane', () => {
    // The transcript column supplies the available width. A cap here would
    // make a lane narrow again, including a nested one.
    const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const laneRules = source.match(/[^{}]*\.item\.subagent[^{}]*\{[^}]*\}/g) ?? [];
    for (const laneRule of laneRules) {
      expect(/max-width\s*:/.test(laneRule)).toBe(false);
    }
  });

  it('leaves the reduced-motion guard last in the file', () => {
    // The new rules must not land after the guard, which carries no cascade
    // weight of its own. reduced-motion.test.ts owns this property; asserting
    // it here too keeps the failure next to the change that would break it.
    const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const start = source.indexOf('@media (prefers-reduced-motion: reduce)');
    expect(start).toBeGreaterThan(-1);
    expect(source.indexOf('.subagent-scroll')).toBeLessThan(start);
  });
});

describe('a row longer than the character cap (B24)', () => {
  const command = `rg --files-with-matches ${'x'.repeat(SUMMARY_ARG_MAX * 2)} /tmp/target`;

  it('carries the whole argument on the title while the text stays capped', () => {
    const item: ChatItem = {
      kind: 'tool',
      id: 't1',
      name: 'Bash',
      input: { command },
      status: 'ok',
    };
    const { container } = render(<ChatItemView item={item} />);
    const arg = container.querySelector('.tool-arg');
    expect(arg).not.toBeNull();
    expect(arg?.getAttribute('title')).toBe(command);
    expect((arg?.textContent ?? '').length).toBeLessThanOrEqual(SUMMARY_ARG_MAX);
    expect((arg?.textContent ?? '').length).toBeGreaterThan(0);
  });

  it('gives the lane row its full description on the title too', () => {
    const description = `Investigate ${'the very long thing '.repeat(12)}end`;
    const item: ChatItem = {
      kind: 'subagent',
      id: 'a1',
      agentType: 'Explore',
      description,
      status: 'ok',
      items: [],
    };
    const { container } = render(<ChatItemView item={item} />);
    const name = container.querySelector('.item.subagent > summary .tool-name');
    expect(name).not.toBeNull();
    expect(name?.getAttribute('title')).toBe(description);
    expect((name?.textContent ?? '').length).toBeLessThanOrEqual(SUMMARY_ARG_MAX);
  });
});
