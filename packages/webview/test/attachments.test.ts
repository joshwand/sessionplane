// The attachment model: what a file becomes, what a chip says about it, and
// what the token estimate is allowed to claim.

import { describe, expect, it, vi } from 'vitest';

import {
  MAX_ATTACHMENTS_PER_TURN,
  MAX_ATTACHMENT_BYTES,
  MAX_IMAGE_DIMENSION,
  MAX_TURN_ATTACHMENT_BYTES,
  estimateImageTokens,
  estimateTextTokens,
} from '@sessionplane/protocol';

import {
  attachmentFromFile,
  base64ByteLength,
  chipDetail,
  classifyMediaType,
  estimateAttachment,
  estimateAttachments,
  formatBytes,
  mentionToken,
  probeImageDimensions,
  turnCapacityRefusal,
  unsupportedFileMessage,
  wireAttachments,
  type PendingAttachment,
} from '../src/attachments.js';
import { attachedEstimateText, sentEstimateText } from '../src/AttachmentChips.js';

/** A one-pixel PNG, as the bytes a real file would hold. */
const PNG_BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

function imageAttachment(width?: number, height?: number): PendingAttachment {
  return {
    id: 'a1',
    source: 'paste',
    label: 'shot.png',
    attachment: { kind: 'image', mediaType: 'image/png', data: 'AAAA', name: 'shot.png' },
    width,
    height,
  };
}

function textAttachment(text: string): PendingAttachment {
  return {
    id: 'a2',
    source: 'selection',
    label: 'src/app.ts',
    attachment: { kind: 'text', text, name: 'src/app.ts' },
    wholeFile: false,
  };
}

describe('media type classification', () => {
  it('accepts the image types the Messages API takes', () => {
    for (const type of ['image/png', 'image/jpeg', 'image/gif', 'image/webp']) {
      expect(classifyMediaType(type)).toBe('image');
    }
  });

  it('accepts pdf and text, and refuses what has no content block', () => {
    expect(classifyMediaType('application/pdf')).toBe('pdf');
    expect(classifyMediaType('text/markdown')).toBe('text');
    expect(classifyMediaType('application/json')).toBe('text');
    expect(classifyMediaType('image/svg+xml')).toBeUndefined();
    expect(classifyMediaType('application/zip')).toBeUndefined();
    expect(classifyMediaType('')).toBeUndefined();
  });

  it('names the type in the refusal, including when there was none', () => {
    expect(unsupportedFileMessage('a.zip', 'application/zip')).toContain('application/zip');
    expect(unsupportedFileMessage('a.bin', '')).toContain('an unrecognized type');
  });
});

describe('token estimates', () => {
  it('prices an image on its real pixels', () => {
    const estimate = estimateAttachment(imageAttachment(840, 216));
    expect(estimate).toEqual({ tokens: estimateImageTokens(840, 216), basis: 'pixels' });
  });

  it('cannot price an image whose dimensions never loaded', () => {
    expect(estimateAttachment(imageAttachment())).toEqual({ tokens: 0, basis: 'unknown' });
  });

  it('does not price an image past the dimension the API accepts', () => {
    // The turn is refused, so a figure for it would price something that will
    // never be sent — and a header claiming billions of pixels would print a
    // number in the quadrillions as though it had been measured.
    expect(estimateAttachment(imageAttachment(MAX_IMAGE_DIMENSION + 1, 10))).toEqual({
      tokens: 0,
      basis: 'unknown',
    });
    expect(estimateAttachment(imageAttachment(10, MAX_IMAGE_DIMENSION + 1))).toEqual({
      tokens: 0,
      basis: 'unknown',
    });
    expect(estimateAttachment(imageAttachment(MAX_IMAGE_DIMENSION, MAX_IMAGE_DIMENSION)).basis).toBe(
      'pixels',
    );
  });

  it('prices text on its length', () => {
    const body = 'x'.repeat(400);
    expect(estimateAttachment(textAttachment(body))).toEqual({
      tokens: estimateTextTokens(body),
      basis: 'chars',
    });
  });

  it('contributes nothing for a pdf, and makes the turn a floor', () => {
    const pdf: PendingAttachment = {
      id: 'a3',
      source: 'file',
      label: 'spec.pdf',
      attachment: { kind: 'pdf', data: 'AAAA', name: 'spec.pdf' },
    };
    expect(estimateAttachment(pdf)).toEqual({ tokens: 0, basis: 'unknown' });
    expect(estimateAttachments([imageAttachment(100, 100), pdf])).toEqual({
      tokens: estimateImageTokens(100, 100),
      partial: true,
    });
  });

  it('sums a fully known set without marking it partial', () => {
    expect(estimateAttachments([imageAttachment(750, 1000), textAttachment('abcd')])).toEqual({
      tokens: 1000 + 1,
      partial: false,
    });
  });

  it('says the number is an estimate, and says when it is only a floor', () => {
    expect(attachedEstimateText({ tokens: 3200, partial: false })).toBe('+3k attached (estimated)');
    expect(attachedEstimateText({ tokens: 3200, partial: true })).toBe(
      '+3k attached (estimated, at least)',
    );
    expect(attachedEstimateText({ tokens: 240, partial: false })).toBe('+240 attached (estimated)');
  });

  it('attributes the post-send number to the daemon and keeps the qualifier', () => {
    expect(sentEstimateText({ tokens: 2100, partial: false })).toBe(
      'Last turn: +2k attached (daemon estimate)',
    );
    expect(sentEstimateText({ tokens: 2100, partial: true })).toBe(
      'Last turn: +2k attached (daemon estimate, at least)',
    );
  });
});

describe('what a turn has room for', () => {
  function sized(id: string, bytes: number): PendingAttachment {
    return {
      id,
      source: 'file',
      label: `${id}.png`,
      attachment: { kind: 'image', mediaType: 'image/png', data: 'AAAA', name: `${id}.png` },
      bytes,
    };
  }

  it('takes an attachment a turn has room for', () => {
    expect(turnCapacityRefusal([sized('a', 1024)], sized('b', 1024))).toBeUndefined();
  });

  it('refuses one past the per-turn count, naming the limit', () => {
    const full = Array.from({ length: MAX_ATTACHMENTS_PER_TURN }, (_, i) => sized(`a${i}`, 8));
    const message = turnCapacityRefusal(full, sized('extra', 8));
    expect(message).toContain('extra.png');
    expect(message).toContain(String(MAX_ATTACHMENTS_PER_TURN));
  });

  it('refuses one that would take the turn past the byte limit, naming the overage', () => {
    const existing = [sized('a', MAX_TURN_ATTACHMENT_BYTES - 1024)];
    const message = turnCapacityRefusal(existing, sized('b', 2048));
    expect(message).toContain('b.png');
    expect(message).toContain(formatBytes(MAX_TURN_ATTACHMENT_BYTES));
    expect(message).toContain(formatBytes(1024));
  });

  it('measures a text attachment in UTF-8 bytes, as the daemon does', () => {
    // Four characters, twelve bytes: a per-turn budget counted in characters
    // would admit a payload the daemon then refuses.
    const emoji: PendingAttachment = {
      id: 't1',
      source: 'paste',
      label: 'notes.txt',
      attachment: { kind: 'text', text: '一二三四', name: 'notes.txt' },
    };
    const existing = [sized('a', MAX_TURN_ATTACHMENT_BYTES - 8)];
    expect(turnCapacityRefusal(existing, emoji)).toContain('notes.txt');
  });
});

describe('chip text', () => {
  it('distinguishes a real selection from a whole-file capture', () => {
    expect(chipDetail(textAttachment('abc'))).toContain('selection');
    expect(chipDetail({ ...textAttachment('abc'), wholeFile: true })).toContain('whole file');
  });

  it('shows an image its dimensions when they are known', () => {
    expect(chipDetail(imageAttachment(840, 216))).toContain('840×216');
    expect(chipDetail(imageAttachment())).not.toContain('×');
  });

  it('formats sizes at each scale', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0 MB');
  });

  it('reports the decoded size of a base64 payload', () => {
    expect(base64ByteLength('AAAA')).toBe(3);
    expect(base64ByteLength('AAA=')).toBe(2);
  });
});

describe('mention text', () => {
  it('contributes the workspace-relative path the model can act on', () => {
    expect(mentionToken('src/app.ts')).toBe('@src/app.ts');
  });

  it('quotes a path with whitespace so it stays one path', () => {
    expect(mentionToken('docs/my notes.md')).toBe('@"docs/my notes.md"');
  });
});

describe('building an attachment from a file', () => {
  it('reads a text file into a text block', async () => {
    const file = new File(['hello world'], 'notes.md', { type: 'text/markdown' });
    const result = await attachmentFromFile(file, 'a1', 'file');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pending.attachment).toEqual({
      kind: 'text',
      text: 'hello world',
      name: 'notes.md',
    });
    expect(result.pending.bytes).toBe(file.size);
  });

  it('reads an image into a base64 block with a preview, unmeasured', async () => {
    const file = new File([PNG_BYTES], 'shot.png', { type: 'image/png' });
    const result = await attachmentFromFile(file, 'a2', 'paste');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { pending } = result;
    expect(pending.attachment.kind).toBe('image');
    if (pending.attachment.kind !== 'image') return;
    expect(pending.attachment.mediaType).toBe('image/png');
    expect(pending.attachment.data).not.toContain('data:');
    expect(pending.previewUrl?.startsWith('data:image/png;base64,')).toBe(true);
    // Dimensions arrive from the decoder afterwards; until they do the image
    // is unpriced rather than priced on a guess.
    expect(pending.width).toBeUndefined();
    expect(estimateAttachment(pending).basis).toBe('unknown');
    expect(estimateAttachment({ ...pending, width: 840, height: 216 }).basis).toBe('pixels');
  });

  it('gives up on dimensions the host never delivers, rather than hanging', async () => {
    // jsdom loads no images and fires neither load nor error, which is the
    // case the probe has to survive.
    vi.useFakeTimers();
    try {
      const probed = probeImageDimensions('data:image/png;base64,AAAA');
      await vi.runAllTimersAsync();
      await expect(probed).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses a file the protocol has no block for', async () => {
    const file = new File([PNG_BYTES], 'archive.zip', { type: 'application/zip' });
    const result = await attachmentFromFile(file, 'a4', 'file');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('archive.zip');
  });

  it('refuses a file over the per-attachment limit, naming the limit and the overage', async () => {
    const oversize = new File([new Uint8Array(MAX_ATTACHMENT_BYTES + 1024)], 'huge.png', {
      type: 'image/png',
    });
    const result = await attachmentFromFile(oversize, 'a6', 'file');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('huge.png');
    expect(result.message).toContain(formatBytes(MAX_ATTACHMENT_BYTES));
    expect(result.message).toContain(formatBytes(1024));
  });

  it('sends the payload the user gave, with no local re-validation', async () => {
    // A png payload declared as jpeg is exactly the case the daemon catches by
    // sniffing; the composer must not quietly correct or drop it.
    const file = new File([PNG_BYTES], 'wrong.jpg', { type: 'image/jpeg' });
    const result = await attachmentFromFile(file, 'a5', 'file');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(wireAttachments([result.pending])).toEqual([result.pending.attachment]);
    if (result.pending.attachment.kind !== 'image') return;
    expect(result.pending.attachment.mediaType).toBe('image/jpeg');
  });
});
