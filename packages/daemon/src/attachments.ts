// Validation and token estimation for attachments on a user turn.
//
// Everything here exists because the layers above the daemon fail quietly. A
// live characterization of @anthropic-ai/claude-agent-sdk 0.3.226 found:
//
//   - A content block whose `type` the Messages API does not know produces an
//     assistant message whose text starts "API Error: 400 ...", while the
//     result message reports subtype "success" and zero usage. No exception is
//     raised anywhere in the SDK.
//   - A block declared image/png whose payload is not a PNG produces a
//     perfectly ordinary, billed turn in which the model apologizes for not
//     being able to read the image.
//   - A multi-megabyte payload that is not a valid image behaves the same way.
//
// None of those are distinguishable downstream from a real answer, so a bad
// attachment has to be caught before it is handed to the runner.

import {
  DOCUMENT_MEDIA_TYPES,
  IMAGE_MEDIA_TYPES,
  MAX_ATTACHMENTS_PER_TURN,
  MAX_ATTACHMENT_BYTES,
  MAX_IMAGE_DIMENSION,
  MAX_TURN_ATTACHMENT_BYTES,
  estimateImageTokens,
  estimateTextTokens,
  isImageMediaType,
  sumTokenEstimates,
  type Attachment,
  type AttachmentTokenEstimate,
  type ImageMediaType,
  type TurnTokenEstimate,
} from '@sessionplane/protocol';

/** A rejected attachment. Callers map this onto their own error surface. */
export class AttachmentError extends Error {}

/**
 * One content block in the Anthropic Messages vocabulary, in the subset this
 * daemon produces. Kept structural rather than importing the API's own types
 * so the runner boundary stays a plain JSON shape.
 */
export type UserContentBlock =
  | import('@sessionplane/protocol').CodexNativeInput
  | { type: 'text'; text: string }
  | {
      type: 'image';
      source:
        | { type: 'base64'; media_type: ImageMediaType; data: string }
        | { type: 'url'; url: string };
    }
  | {
      type: 'document';
      title?: string;
      source:
        | { type: 'base64'; media_type: 'application/pdf'; data: string }
        | { type: 'text'; media_type: 'text/plain'; data: string };
    };

const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
/**
 * The prefix of a data: URI, up to and including the comma. The part before
 * the comma is a media type followed by any number of `;parameter` clauses,
 * one of which may be the `;base64` encoding marker. Parsing the whole prefix
 * rather than matching a fixed `type[;base64]` shape keeps
 * `data:image/png;charset=utf-8;base64,...` from falling through to the base64
 * decoder and being blamed on its payload.
 */
const DATA_URI_PATTERN = /^data:([^,]*),/;

/** Media type a data: URI means when it names none, per RFC 2397. */
const DATA_URI_DEFAULT_MEDIA_TYPE = 'text/plain';

/** Bytes of file header worth keeping for format sniffing. */
const SNIFF_BYTES = 64;

/** Bytes at the end of a file searched for its end-of-file marker. */
const TRAILER_WINDOW_BYTES = 32;

/** The value a caller sent where a base64 string was required. */
function requireString(value: unknown, label: string): string {
  if (typeof value !== 'string') {
    throw new AttachmentError(`${label}: data must be a base64 string, got ${typeof value}`);
  }
  return value;
}

/**
 * Strip a data: URI wrapper if the client sent one, cross-checking its
 * declared media type against the attachment's. Clients that build payloads
 * from a browser FileReader get a data: URI by default, so accepting it is
 * worth the few lines; accepting it silently while it disagreed with the
 * declared type would not be.
 *
 * Media types are compared case-insensitively: RFC 2045 makes the type,
 * subtype, and parameter names case-insensitive, so `data:IMAGE/PNG` and
 * `image/png` name the same format and refusing the pair would be wrong.
 */
function unwrapDataUri(data: string, declaredMediaType: string, label: string): string {
  const match = DATA_URI_PATTERN.exec(data);
  if (match === null) return data;
  const [mediaType = '', ...parameters] = (match[1] ?? '').split(';');
  const isBase64 = parameters.some((parameter) => parameter.trim().toLowerCase() === 'base64');
  if (!isBase64) {
    throw new AttachmentError(`${label}: data: URI is not base64-encoded; send base64 payload bytes`);
  }
  const uriMediaType = mediaType.trim() === '' ? DATA_URI_DEFAULT_MEDIA_TYPE : mediaType.trim();
  if (uriMediaType.toLowerCase() !== declaredMediaType.toLowerCase()) {
    throw new AttachmentError(
      `${label}: data: URI declares ${uriMediaType} but the attachment declares ${declaredMediaType}`,
    );
  }
  return data.slice(match[0].length);
}

/**
 * Decode base64 strictly. Node's decoder discards characters it does not
 * recognize rather than failing, so a truncated or mangled payload would
 * otherwise decode to plausible-looking garbage and be billed as a real turn.
 *
 * Padding is optional, which is what the protocol's `data` field documents:
 * `=` characters carry no information, and a client that strips them is
 * sending the same bytes. What is refused is a length that cannot be a whole
 * number of bytes (4n+1 encoded characters), padding that disagrees with the
 * length, and any character outside the standard alphabet.
 */
function decodeBase64(data: string, label: string): Buffer {
  const compact = data.replace(/\s+/g, '');
  if (compact.length === 0) throw new AttachmentError(`${label}: empty payload`);
  if (!BASE64_PATTERN.test(compact)) {
    throw new AttachmentError(`${label}: payload is not valid base64`);
  }
  const padding = compact.length - compact.replace(/=+$/, '').length;
  if (padding > 0 && compact.length % 4 !== 0) {
    throw new AttachmentError(`${label}: payload is not valid base64`);
  }
  if ((compact.length - padding) % 4 === 1) {
    throw new AttachmentError(`${label}: payload is not valid base64`);
  }
  return Buffer.from(compact, 'base64');
}

function assertSize(bytes: number, label: string): void {
  if (bytes > MAX_ATTACHMENT_BYTES) {
    throw new AttachmentError(
      `${label}: ${bytes} bytes exceeds the ${MAX_ATTACHMENT_BYTES}-byte per-attachment limit ` +
        `by ${bytes - MAX_ATTACHMENT_BYTES} bytes`,
    );
  }
}

/** The image format a buffer's magic bytes say it is, or undefined. */
export function sniffImageMediaType(bytes: Buffer): ImageMediaType | undefined {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes.length >= 6) {
    const head = bytes.subarray(0, 6).toString('latin1');
    if (head === 'GIF87a' || head === 'GIF89a') return 'image/gif';
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString('latin1') === 'RIFF' &&
    bytes.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return undefined;
}

/** Whether a buffer's magic bytes say it is a PDF. */
export function looksLikePdf(bytes: Buffer): boolean {
  return bytes.length >= 5 && bytes.subarray(0, 5).toString('latin1') === '%PDF-';
}

export interface ImageDimensions {
  width: number;
  height: number;
}

function pngDimensions(bytes: Buffer): ImageDimensions | undefined {
  // 8-byte signature, 4-byte chunk length, 'IHDR', then width and height.
  if (bytes.length < 24 || bytes.subarray(12, 16).toString('latin1') !== 'IHDR') return undefined;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function gifDimensions(bytes: Buffer): ImageDimensions | undefined {
  if (bytes.length < 10) return undefined;
  return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
}

function jpegDimensions(bytes: Buffer): ImageDimensions | undefined {
  // Walk the marker segments to the start-of-frame, which is the only one
  // carrying the frame size. SOF0..SOF15 minus the non-frame markers that
  // share the range (DHT 0xc4, JPG 0xc8, DAC 0xcc).
  let offset = 2;
  while (offset + 1 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    // Any number of 0xff fill bytes may precede a marker, so the marker is the
    // first byte after the run, not the byte after the first 0xff. Reading the
    // second 0xff of a run as the marker gives a nonsense segment length and
    // walks straight off the end of a legal file.
    let markerAt = offset + 1;
    while (markerAt < bytes.length && bytes[markerAt] === 0xff) markerAt += 1;
    if (markerAt >= bytes.length) return undefined;
    const marker = bytes[markerAt] ?? 0;
    // 0xff00 is a stuffed 0xff inside entropy-coded data, not a marker.
    if (marker === 0x00 || marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset = markerAt + 1;
      continue;
    }
    if (marker === 0xd9) return undefined; // end of image, no frame seen
    if (markerAt + 2 >= bytes.length) return undefined;
    const segmentLength = bytes.readUInt16BE(markerAt + 1);
    const isFrame =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      if (markerAt + 8 >= bytes.length) return undefined;
      return { width: bytes.readUInt16BE(markerAt + 6), height: bytes.readUInt16BE(markerAt + 4) };
    }
    if (segmentLength < 2) return undefined;
    offset = markerAt + 1 + segmentLength;
  }
  return undefined;
}

function webpDimensions(bytes: Buffer): ImageDimensions | undefined {
  if (bytes.length < 16) return undefined;
  const chunk = bytes.subarray(12, 16).toString('latin1');
  if (chunk === 'VP8X' && bytes.length >= 30) {
    // 24-bit little-endian canvas size, stored minus one.
    const width = bytes.readUIntLE(24, 3) + 1;
    const height = bytes.readUIntLE(27, 3) + 1;
    return { width, height };
  }
  if (chunk === 'VP8 ' && bytes.length >= 30) {
    // Key-frame header: 3-byte start code, then 14-bit dimensions.
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return undefined;
    return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === 'VP8L' && bytes.length >= 25) {
    if (bytes[20] !== 0x2f) return undefined;
    const packed = bytes.readUInt32LE(21);
    return { width: (packed & 0x3fff) + 1, height: ((packed >>> 14) & 0x3fff) + 1 };
  }
  return undefined;
}

/** Pixel dimensions read out of an image file's own header, when parseable. */
export function readImageDimensions(
  mediaType: ImageMediaType,
  bytes: Buffer,
): ImageDimensions | undefined {
  const dimensions =
    mediaType === 'image/png'
      ? pngDimensions(bytes)
      : mediaType === 'image/gif'
        ? gifDimensions(bytes)
        : mediaType === 'image/jpeg'
          ? jpegDimensions(bytes)
          : webpDimensions(bytes);
  if (dimensions === undefined) return undefined;
  if (dimensions.width <= 0 || dimensions.height <= 0) return undefined;
  return dimensions;
}

/**
 * Whether a buffer carries the end-of-file marker its format requires.
 *
 * This is deliberately not a decode. A full decode would need a codec per
 * format and would still not tell the daemon anything it acts on differently.
 * What it catches is the case the file's header comment names as failure mode
 * 2: a payload that is a plausible header and nothing else — a screenshot that
 * lost its tail in transit, a truncated upload, a hand-built 24-byte PNG. Every
 * accepted format terminates in a fixed marker, so its absence means the bytes
 * are not a whole file, and a whole file is what the API is being billed to
 * read.
 *
 * The marker is looked for in a short trailing window rather than at the exact
 * end, because trailing padding after the marker is common in the wild
 * (scanner-written JPEGs, GIFs with appended metadata) and is not corruption.
 *
 * What this deliberately does not do is infer a minimum byte count from the
 * declared dimensions. Compression ratios are unbounded: a 4000x4000 PNG of one
 * flat colour is a few kilobytes, so any such floor would refuse real files.
 */
function hasTrailerMarker(mediaType: ImageMediaType, bytes: Buffer): boolean {
  const window = bytes.subarray(Math.max(0, bytes.length - TRAILER_WINDOW_BYTES));
  switch (mediaType) {
    case 'image/png':
      // The IEND chunk: length 0, type, CRC.
      return window.includes(Buffer.from('IEND', 'latin1'));
    case 'image/jpeg':
      return window.includes(Buffer.from([0xff, 0xd9]));
    case 'image/gif':
      return window.includes(0x3b);
    case 'image/webp': {
      // RIFF carries its own length instead of a trailer: the field is the byte
      // count after it, so a truncated file declares more than it has.
      if (bytes.length < 12) return false;
      return bytes.readUInt32LE(4) + 8 <= bytes.length;
    }
  }
}

function validateImage(
  attachment: Extract<Attachment, { kind: 'image' }>,
  label: string,
): { block: UserContentBlock; bytes: number; estimate: AttachmentTokenEstimate } {
  if (!isImageMediaType(attachment.mediaType)) {
    throw new AttachmentError(
      `${label}: unsupported image type ${String(attachment.mediaType)}; accepted: ${IMAGE_MEDIA_TYPES.join(', ')}`,
    );
  }
  const raw = unwrapDataUri(requireString(attachment.data, label), attachment.mediaType, label);
  const bytes = decodeBase64(raw, label);
  assertSize(bytes.length, label);
  const sniffed = sniffImageMediaType(bytes.subarray(0, SNIFF_BYTES));
  if (sniffed === undefined) {
    throw new AttachmentError(`${label}: payload is not a recognizable image file`);
  }
  if (sniffed !== attachment.mediaType) {
    throw new AttachmentError(
      `${label}: declared ${attachment.mediaType} but the payload is ${sniffed}`,
    );
  }
  if (!hasTrailerMarker(sniffed, bytes)) {
    throw new AttachmentError(
      `${label}: ${sniffed} payload is truncated or incomplete; its end-of-file marker is missing`,
    );
  }
  const dimensions = readImageDimensions(sniffed, bytes);
  if (
    dimensions !== undefined &&
    (dimensions.width > MAX_IMAGE_DIMENSION || dimensions.height > MAX_IMAGE_DIMENSION)
  ) {
    throw new AttachmentError(
      `${label}: image is ${dimensions.width}x${dimensions.height}, over the ` +
        `${MAX_IMAGE_DIMENSION}x${MAX_IMAGE_DIMENSION} limit the API accepts; resize it before attaching`,
    );
  }
  const estimate: AttachmentTokenEstimate =
    dimensions === undefined
      ? { tokens: 0, basis: 'unknown' }
      : { tokens: estimateImageTokens(dimensions.width, dimensions.height), basis: 'pixels' };
  return {
    block: {
      type: 'image',
      source: { type: 'base64', media_type: sniffed, data: bytes.toString('base64') },
    },
    bytes: bytes.length,
    estimate,
  };
}

function validateImageUrl(
  attachment: Extract<Attachment, { kind: 'imageUrl' }>,
  label: string,
): { block: UserContentBlock; bytes: number; estimate: AttachmentTokenEstimate } {
  let parsed: URL;
  try {
    parsed = new URL(attachment.url);
  } catch {
    throw new AttachmentError(`${label}: not a valid URL`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AttachmentError(`${label}: image URLs must be http or https, got ${parsed.protocol}`);
  }
  // The bytes are fetched by Anthropic's servers, so the daemon never sees the
  // image and cannot size it. Reported as unknown rather than guessed.
  return {
    block: { type: 'image', source: { type: 'url', url: parsed.toString() } },
    bytes: 0,
    estimate: { tokens: 0, basis: 'unknown' },
  };
}

function validatePdf(
  attachment: Extract<Attachment, { kind: 'pdf' }>,
  label: string,
): { block: UserContentBlock; bytes: number; estimate: AttachmentTokenEstimate } {
  const raw = unwrapDataUri(requireString(attachment.data, label), 'application/pdf', label);
  const bytes = decodeBase64(raw, label);
  assertSize(bytes.length, label);
  if (!looksLikePdf(bytes.subarray(0, SNIFF_BYTES))) {
    throw new AttachmentError(`${label}: payload is not a PDF file`);
  }
  const block: UserContentBlock = {
    type: 'document',
    source: { type: 'base64', media_type: 'application/pdf', data: bytes.toString('base64') },
  };
  if (attachment.name !== undefined && attachment.name !== '') block.title = attachment.name;
  // A PDF's token cost is driven by its rendered page count and the text on
  // each page, neither of which is readable from the file without a parser
  // that handles compressed object streams. Left unknown rather than
  // extrapolated from byte count, which correlates with embedded fonts and
  // images more than with tokens.
  return { block, bytes: bytes.length, estimate: { tokens: 0, basis: 'unknown' } };
}

function validateText(
  attachment: Extract<Attachment, { kind: 'text' }>,
  label: string,
): { block: UserContentBlock; bytes: number; estimate: AttachmentTokenEstimate } {
  if (typeof attachment.text !== 'string' || attachment.text.length === 0) {
    throw new AttachmentError(`${label}: empty text attachment`);
  }
  const bytes = Buffer.byteLength(attachment.text, 'utf8');
  assertSize(bytes, label);
  const block: UserContentBlock = {
    type: 'document',
    source: { type: 'text', media_type: 'text/plain', data: attachment.text },
  };
  if (attachment.name !== undefined && attachment.name !== '') block.title = attachment.name;
  return { block, bytes, estimate: { tokens: estimateTextTokens(attachment.text), basis: 'chars' } };
}

export interface ValidatedAttachments {
  /** The attachment blocks, in the order given, ready to append after the prose. */
  blocks: UserContentBlock[];
  /** Estimated token cost of those blocks. Never exact — see attachments.ts. */
  estimate: TurnTokenEstimate;
}

/**
 * Check one turn's attachments and turn them into content blocks.
 *
 * Throws AttachmentError on the first problem, naming the offending
 * attachment by index so a client with several chips can say which one.
 */
export function validateAttachments(attachments: readonly Attachment[]): ValidatedAttachments {
  if (attachments.length > MAX_ATTACHMENTS_PER_TURN) {
    throw new AttachmentError(
      `${attachments.length} attachments exceeds the per-turn limit of ${MAX_ATTACHMENTS_PER_TURN}`,
    );
  }
  const blocks: UserContentBlock[] = [];
  const estimates: AttachmentTokenEstimate[] = [];
  let totalBytes = 0;
  for (const [index, attachment] of attachments.entries()) {
    const label = `attachment ${index}`;
    if (attachment === null || typeof attachment !== 'object') {
      throw new AttachmentError(`${label}: not an object`);
    }
    const checked =
      attachment.kind === 'image'
        ? validateImage(attachment, label)
        : attachment.kind === 'imageUrl'
          ? validateImageUrl(attachment, label)
          : attachment.kind === 'pdf'
            ? validatePdf(attachment, label)
            : attachment.kind === 'text'
              ? validateText(attachment, label)
              : undefined;
    if (checked === undefined) {
      throw new AttachmentError(
        `${label}: unsupported kind ${String((attachment as { kind?: unknown }).kind)}; ` +
          `accepted kinds carry image (${IMAGE_MEDIA_TYPES.join(', ')}) or document ` +
          `(${DOCUMENT_MEDIA_TYPES.join(', ')}) content`,
      );
    }
    totalBytes += checked.bytes;
    if (totalBytes > MAX_TURN_ATTACHMENT_BYTES) {
      // Named by index as well as by total, because the client's useful move is
      // to drop or shrink this attachment, not the whole turn.
      throw new AttachmentError(
        `${label}: attachments total ${totalBytes} bytes, over the ` +
          `${MAX_TURN_ATTACHMENT_BYTES}-byte per-turn limit by ${totalBytes - MAX_TURN_ATTACHMENT_BYTES} bytes`,
      );
    }
    blocks.push(checked.block);
    estimates.push(checked.estimate);
  }
  return { blocks, estimate: sumTokenEstimates(estimates) };
}
