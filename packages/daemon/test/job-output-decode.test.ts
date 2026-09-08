import { describe, expect, it } from 'vitest';

import { decodeOutputPrefix } from '../src/job-output-decode.js';

const decode = (value: string | number[], options: { maxBytes: number; maxLines: number; final?: boolean }) =>
  decodeOutputPrefix(typeof value === 'string' ? Buffer.from(value) : Buffer.from(value), options);

describe('decodeOutputPrefix', () => {
  it('bounds ASCII by raw/rendered bytes and counts a final partial line', () => {
    expect(decode('alpha\nbeta', { maxBytes: 6, maxLines: 10 })).toMatchObject({ text: 'alpha\n', consumedBytes: 6, lines: 1, needsMoreBytes: true });
    expect(decode('alpha\nbeta', { maxBytes: 20, maxLines: 1 })).toMatchObject({ text: 'alpha\n', consumedBytes: 6, lines: 1, needsMoreBytes: true });
    expect(decode('beta', { maxBytes: 20, maxLines: 1 })).toMatchObject({ text: 'beta', lines: 1 });
  });

  it('keeps complete two-, three-, and four-byte code points intact', () => {
    for (const value of ['é', '€', '😀']) {
      const raw = Buffer.from(value);
      expect(decode([...raw], { maxBytes: raw.length, maxLines: 1 })).toMatchObject({ text: value, consumedBytes: raw.length });
    }
  });

  it('signals the exact cap required for indivisible UTF-8 code points', () => {
    for (const value of ['é', '€', '😀']) {
      const raw = Buffer.from(value);
      expect(decode([...raw], { maxBytes: raw.length - 1, maxLines: 1 }))
        .toMatchObject({ text: '', consumedBytes: 0, needsMoreBytes: true, minimumBytes: raw.length });
    }
  });

  it('does not replace a valid sequence split at every boundary before final input', () => {
    for (const value of ['é', '€', '😀']) {
      const raw = Buffer.from(value);
      for (let split = 1; split < raw.length; split++) {
        expect(decode([...raw.subarray(0, split)], { maxBytes: 100, maxLines: 10 })).toEqual({ text: '', consumedBytes: 0, lines: 0, binary: false, controls: false, needsMoreBytes: true });
      }
    }
  });

  it('HTML-escapes text and safely represents controls and invalid bytes', () => {
    expect(decode('<&>"\'\t\n', { maxBytes: 100, maxLines: 10 })).toMatchObject({ text: '&lt;&amp;&gt;&quot;&#39;\t\n', binary: false, controls: false });
    expect(decode([0x1b, 0x0d, 0x08, 0x00, 0xe2, 0x80, 0xae, 0xff], { maxBytes: 100, maxLines: 10, final: true }))
      .toMatchObject({ text: '\\x1B\\x0D\\x08\\x00\\u{202E}\\xFF', binary: true, controls: true });
  });

  it('counts blank newline-delimited lines at a line cap', () => {
    expect(decode('a\n\nb', { maxBytes: 100, maxLines: 2 }))
      .toMatchObject({ text: 'a\n\n', consumedBytes: 3, lines: 2, needsMoreBytes: true });
  });

  it('reports a byte cap too small for the next indivisible rendered token', () => {
    expect(decode('<', { maxBytes: 3, maxLines: 1 })).toEqual({ text: '', consumedBytes: 0, lines: 0, binary: false, controls: false, needsMoreBytes: true, minimumBytes: 4 });
    expect(decode('a<', { maxBytes: 4, maxLines: 1 })).toEqual({ text: 'a', consumedBytes: 1, lines: 1, binary: false, controls: false, needsMoreBytes: true, minimumBytes: 5 });
  });

  it('escapes an incomplete sequence only when final input is declared', () => {
    expect(decode([0xf0, 0x9f], { maxBytes: 100, maxLines: 1 })).toMatchObject({ text: '', consumedBytes: 0, needsMoreBytes: true, binary: false });
    expect(decode([0xf0, 0x9f], { maxBytes: 100, maxLines: 1, final: true })).toMatchObject({ text: '\\xF0\\x9F', consumedBytes: 2, binary: true });
  });

  it('accounts for mixed raw bytes and rendered expansion without crossing either cap', () => {
    expect(decode([0x61, 0xc3, 0xa9, 0x1b, 0x3c, 0x62], { maxBytes: 7, maxLines: 1 }))
      .toEqual({ text: 'aé\\x1B', consumedBytes: 4, lines: 1, binary: false, controls: true, needsMoreBytes: true, minimumBytes: 11 });
  });
});
