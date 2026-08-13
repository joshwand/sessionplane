import { describe, expect, it } from 'vitest';

import {
  ATTACHMENT_KINDS,
  DOCUMENT_MEDIA_TYPES,
  IMAGE_MEDIA_TYPES,
  IMAGE_PIXELS_PER_TOKEN,
  MAX_ATTACHMENTS_PER_TURN,
  MAX_ATTACHMENT_BYTES,
  MAX_TURN_ATTACHMENT_BYTES,
  estimateImageTokens,
  estimateTextTokens,
  isAttachmentKind,
  isDocumentMediaType,
  isImageMediaType,
  sumTokenEstimates,
} from '../src/index.js';

describe('attachment vocabulary', () => {
  it('accepts exactly the media types the Messages API takes as a base64 image source', () => {
    expect([...IMAGE_MEDIA_TYPES]).toEqual(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);
    expect(isImageMediaType('image/png')).toBe(true);
    expect(isImageMediaType('image/bmp')).toBe(false);
    expect(isImageMediaType('image/svg+xml')).toBe(false);
  });

  it('accepts exactly the document media types with a defined source shape', () => {
    expect([...DOCUMENT_MEDIA_TYPES]).toEqual(['application/pdf', 'text/plain']);
    expect(isDocumentMediaType('application/pdf')).toBe(true);
    expect(isDocumentMediaType('text/markdown')).toBe(false);
  });

  it('names its kinds', () => {
    expect([...ATTACHMENT_KINDS]).toEqual(['image', 'imageUrl', 'pdf', 'text']);
    expect(isAttachmentKind('pdf')).toBe(true);
    expect(isAttachmentKind('file')).toBe(false);
  });

  it('keeps the per-turn ceiling under the per-attachment one times the count limit', () => {
    expect(MAX_ATTACHMENT_BYTES).toBeLessThan(MAX_TURN_ATTACHMENT_BYTES);
    expect(MAX_TURN_ATTACHMENT_BYTES).toBeLessThan(MAX_ATTACHMENT_BYTES * MAX_ATTACHMENTS_PER_TURN);
  });
});

describe('token estimation', () => {
  it('prices an image by pixel area', () => {
    expect(estimateImageTokens(750, 1)).toBe(1);
    expect(estimateImageTokens(1000, 1000)).toBe(Math.ceil(1_000_000 / IMAGE_PIXELS_PER_TOKEN));
  });

  it('matches the live measurement for the probe image', () => {
    // An 840x216 PNG moved cache_creation_input_tokens by 253 against the same
    // turn without it. The estimator has to land close to that, with the
    // remainder explained by the differing prompt text rather than by the
    // formula being wrong.
    const estimated = estimateImageTokens(840, 216);
    expect(estimated).toBe(242);
    expect(Math.abs(estimated - 253)).toBeLessThan(20);
  });

  it('refuses to invent a number for a dimensionless image', () => {
    expect(estimateImageTokens(0, 100)).toBe(0);
    expect(estimateImageTokens(-5, 100)).toBe(0);
    expect(estimateImageTokens(Number.NaN, 100)).toBe(0);
  });

  it('prices text by character count', () => {
    expect(estimateTextTokens('')).toBe(0);
    expect(estimateTextTokens('abcd')).toBe(1);
    expect(estimateTextTokens('abcde')).toBe(2);
  });

  it('sums estimates and flags a turn it could not fully account for', () => {
    expect(sumTokenEstimates([])).toEqual({ tokens: 0, partial: false });
    expect(
      sumTokenEstimates([
        { tokens: 100, basis: 'pixels' },
        { tokens: 20, basis: 'chars' },
      ]),
    ).toEqual({ tokens: 120, partial: false });
    expect(
      sumTokenEstimates([
        { tokens: 100, basis: 'pixels' },
        { tokens: 0, basis: 'unknown' },
      ]),
    ).toEqual({ tokens: 100, partial: true });
  });
});
