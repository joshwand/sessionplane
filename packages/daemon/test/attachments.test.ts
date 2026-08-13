// Attachment validation, against real files of each accepted format built
// here byte by byte rather than checked-in binaries.

import { deflateSync, crc32 } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { MAX_ATTACHMENTS_PER_TURN, MAX_ATTACHMENT_BYTES, type Attachment } from '@vsagent/protocol';

import {
  AttachmentError,
  looksLikePdf,
  readImageDimensions,
  sniffImageMediaType,
  validateAttachments,
} from '../src/attachments.js';

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([length, body, checksum]);
}

/** A real, decodable RGB PNG of the given size. */
function makePng(width: number, height: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // truecolour
  const scanline = Buffer.alloc(1 + width * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => scanline));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function makeGif(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(14);
  bytes.write('GIF89a', 0, 'latin1');
  bytes.writeUInt16LE(width, 6);
  bytes.writeUInt16LE(height, 8);
  bytes[13] = 0x3b; // trailer
  return bytes;
}

function makeJpeg(width: number, height: number): Buffer {
  const app0 = Buffer.concat([
    Buffer.from([0xff, 0xe0, 0x00, 0x10]),
    Buffer.from('JFIF\0', 'latin1'),
    Buffer.from([0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]),
  ]);
  const sof = Buffer.alloc(21);
  sof.writeUInt16BE(0xffc0, 0);
  sof.writeUInt16BE(17, 2);
  sof[4] = 8;
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  sof[9] = 3;
  sof.set([0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01], 10);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    app0,
    sof.subarray(0, 19),
    Buffer.from([0xff, 0xd9]),
  ]);
}

function makeWebpLossless(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(30);
  bytes.write('RIFF', 0, 'latin1');
  bytes.writeUInt32LE(22, 4);
  bytes.write('WEBP', 8, 'latin1');
  bytes.write('VP8L', 12, 'latin1');
  bytes.writeUInt32LE(10, 16);
  bytes[20] = 0x2f;
  bytes.writeUInt32LE((width - 1) | ((height - 1) << 14), 21);
  return bytes;
}

function makePdf(): Buffer {
  return Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'latin1');
}

const png = makePng(840, 216);

function imageAttachment(overrides: Partial<Attachment> = {}): Attachment {
  return { kind: 'image', mediaType: 'image/png', data: png.toString('base64'), ...overrides } as Attachment;
}

describe('format sniffing', () => {
  it('recognizes each accepted image format from its magic bytes', () => {
    expect(sniffImageMediaType(makePng(2, 2))).toBe('image/png');
    expect(sniffImageMediaType(makeGif(2, 2))).toBe('image/gif');
    expect(sniffImageMediaType(makeJpeg(2, 2))).toBe('image/jpeg');
    expect(sniffImageMediaType(makeWebpLossless(2, 2))).toBe('image/webp');
  });

  it('recognizes nothing in bytes that are not an image', () => {
    expect(sniffImageMediaType(Buffer.from('not an image at all', 'utf8'))).toBeUndefined();
    expect(sniffImageMediaType(makePdf())).toBeUndefined();
    expect(sniffImageMediaType(Buffer.alloc(0))).toBeUndefined();
  });

  it('recognizes a PDF and nothing else as a PDF', () => {
    expect(looksLikePdf(makePdf())).toBe(true);
    expect(looksLikePdf(makePng(2, 2))).toBe(false);
  });
});

describe('dimension reading', () => {
  it('reads real dimensions out of each format header', () => {
    expect(readImageDimensions('image/png', makePng(840, 216))).toEqual({ width: 840, height: 216 });
    expect(readImageDimensions('image/gif', makeGif(64, 48))).toEqual({ width: 64, height: 48 });
    expect(readImageDimensions('image/jpeg', makeJpeg(320, 200))).toEqual({ width: 320, height: 200 });
    expect(readImageDimensions('image/webp', makeWebpLossless(100, 50))).toEqual({
      width: 100,
      height: 50,
    });
  });

  it('returns nothing rather than a guess when the header does not parse', () => {
    const truncated = makePng(10, 10).subarray(0, 12);
    expect(readImageDimensions('image/png', truncated)).toBeUndefined();
  });
});

describe('validateAttachments', () => {
  it('turns an image into a base64 image block and estimates it from real pixels', () => {
    const result = validateAttachments([imageAttachment()]);
    expect(result.blocks).toHaveLength(1);
    expect(result.blocks[0]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: png.toString('base64') },
    });
    expect(result.estimate).toEqual({ tokens: Math.ceil((840 * 216) / 750), partial: false });
  });

  it('accepts a data: URI wrapper and strips it', () => {
    const result = validateAttachments([
      imageAttachment({ data: `data:image/png;base64,${png.toString('base64')}` } as Partial<Attachment>),
    ]);
    expect(result.blocks[0]).toMatchObject({
      source: { type: 'base64', data: png.toString('base64') },
    });
  });

  it('rejects a data: URI whose media type disagrees with the attachment', () => {
    expect(() =>
      validateAttachments([
        imageAttachment({ data: `data:image/gif;base64,${png.toString('base64')}` } as Partial<Attachment>),
      ]),
    ).toThrow(/declares image\/gif but the attachment declares image\/png/);
  });

  it('rejects an unsupported image media type', () => {
    expect(() =>
      validateAttachments([imageAttachment({ mediaType: 'image/bmp' } as Partial<Attachment>)]),
    ).toThrow(/unsupported image type image\/bmp/);
  });

  it('rejects a payload whose bytes are not the declared format', () => {
    // Upstream this is silent: the API accepts the block, bills the turn, and
    // the model apologizes in prose for not being able to read the image.
    expect(() =>
      validateAttachments([imageAttachment({ mediaType: 'image/jpeg' } as Partial<Attachment>)]),
    ).toThrow(/declared image\/jpeg but the payload is image\/png/);
  });

  it('rejects a payload that is valid base64 but not any image', () => {
    expect(() =>
      validateAttachments([
        imageAttachment({ data: Buffer.from('not-a-png').toString('base64') } as Partial<Attachment>),
      ]),
    ).toThrow(/not a recognizable image file/);
  });

  it('rejects malformed base64 instead of letting Node decode it to garbage', () => {
    expect(() => validateAttachments([imageAttachment({ data: 'nope!!!' } as Partial<Attachment>)])).toThrow(
      /not valid base64/,
    );
  });

  it('rejects an empty payload', () => {
    expect(() => validateAttachments([imageAttachment({ data: '' } as Partial<Attachment>)])).toThrow(
      /empty payload/,
    );
  });

  it('rejects an attachment over the per-attachment byte ceiling', () => {
    const oversize = makePng(4000, 4000);
    expect(oversize.length).toBeLessThan(MAX_ATTACHMENT_BYTES);
    const padded = Buffer.alloc(MAX_ATTACHMENT_BYTES + 1024);
    makePng(2, 2).copy(padded);
    expect(() =>
      validateAttachments([imageAttachment({ data: padded.toString('base64') } as Partial<Attachment>)]),
    ).toThrow(/exceeds the .* per-attachment limit/);
  });

  it('rejects more attachments than a turn may carry', () => {
    const many = Array.from({ length: MAX_ATTACHMENTS_PER_TURN + 1 }, () => imageAttachment());
    expect(() => validateAttachments(many)).toThrow(/exceeds the per-turn limit/);
  });

  it('rejects a kind it does not know', () => {
    expect(() => validateAttachments([{ kind: 'video', data: 'AAAA' } as unknown as Attachment])).toThrow(
      /unsupported kind video/,
    );
  });

  it('names the offending attachment by index', () => {
    expect(() =>
      validateAttachments([imageAttachment(), imageAttachment({ data: 'nope!!!' } as Partial<Attachment>)]),
    ).toThrow(/^attachment 1: /);
  });

  it('throws AttachmentError so callers can map it onto their own error surface', () => {
    let caught: unknown;
    try {
      validateAttachments([imageAttachment({ data: 'nope!!!' } as Partial<Attachment>)]);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AttachmentError);
  });

  it('carries a text attachment as a titled plain-text document', () => {
    const result = validateAttachments([
      { kind: 'text', text: 'selected lines here', name: 'main.ts:10-12' },
    ]);
    expect(result.blocks[0]).toEqual({
      type: 'document',
      title: 'main.ts:10-12',
      source: { type: 'text', media_type: 'text/plain', data: 'selected lines here' },
    });
    expect(result.estimate).toEqual({ tokens: Math.ceil('selected lines here'.length / 4), partial: false });
  });

  it('rejects an empty text attachment', () => {
    expect(() => validateAttachments([{ kind: 'text', text: '' }])).toThrow(/empty text attachment/);
  });

  it('carries a PDF as a base64 document but will not pretend to know its token cost', () => {
    const pdf = makePdf();
    const result = validateAttachments([{ kind: 'pdf', data: pdf.toString('base64'), name: 'spec.pdf' }]);
    expect(result.blocks[0]).toEqual({
      type: 'document',
      title: 'spec.pdf',
      source: { type: 'base64', media_type: 'application/pdf', data: pdf.toString('base64') },
    });
    expect(result.estimate).toEqual({ tokens: 0, partial: true });
  });

  it('rejects a PDF attachment that is not a PDF', () => {
    expect(() => validateAttachments([{ kind: 'pdf', data: png.toString('base64') }])).toThrow(
      /not a PDF file/,
    );
  });

  it('passes an http image URL through unsized', () => {
    const result = validateAttachments([{ kind: 'imageUrl', url: 'https://example.com/a.png' }]);
    expect(result.blocks[0]).toEqual({
      type: 'image',
      source: { type: 'url', url: 'https://example.com/a.png' },
    });
    expect(result.estimate).toEqual({ tokens: 0, partial: true });
  });

  it('rejects a non-http image URL', () => {
    expect(() => validateAttachments([{ kind: 'imageUrl', url: 'file:///etc/passwd' }])).toThrow(
      /must be http or https/,
    );
    expect(() => validateAttachments([{ kind: 'imageUrl', url: 'not a url' }])).toThrow(/not a valid URL/);
  });

  it('sums a mixed turn and marks it partial when one piece could not be estimated', () => {
    const result = validateAttachments([
      imageAttachment(),
      { kind: 'text', text: 'abcd' },
      { kind: 'pdf', data: makePdf().toString('base64') },
    ]);
    expect(result.blocks).toHaveLength(3);
    expect(result.estimate.tokens).toBe(Math.ceil((840 * 216) / 750) + 1);
    expect(result.estimate.partial).toBe(true);
  });

  it('produces nothing for no attachments', () => {
    expect(validateAttachments([])).toEqual({ blocks: [], estimate: { tokens: 0, partial: false } });
  });
});
