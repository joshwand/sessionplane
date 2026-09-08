/**
 * Safe, bounded rendering of a raw job-output prefix. This deliberately has no
 * cursor or I/O knowledge: callers retain `consumedBytes` and provide the next
 * raw prefix themselves.
 */
export interface DecodeOutputOptions {
  /** Maximum raw bytes consumed and maximum UTF-8 bytes in `text`. */
  maxBytes: number;
  /** Maximum displayed lines; a final non-newline line counts as a line. */
  maxLines: number;
  /** Treat an incomplete UTF-8 sequence at the end as invalid bytes. */
  final?: boolean;
}

export interface DecodedOutputPrefix {
  /** HTML-encoded display data. A consumer must insert this as already-escaped text, never escape it again. */
  text: string;
  consumedBytes: number;
  lines: number;
  binary: boolean;
  controls: boolean;
  /** More supplied bytes, or a valid sequence split at the supplied end, remain. */
  needsMoreBytes?: boolean;
  /** The smallest total byte cap which could include the next indivisible token. */
  minimumBytes?: number;
}

type Token = { sourceBytes: number; rendered: string; binary: boolean; controls: boolean; incomplete?: boolean };

const encoder = new TextEncoder();

export function decodeOutputPrefix(input: Buffer | Uint8Array, options: DecodeOutputOptions): DecodedOutputPrefix {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const maxBytes = validLimit(options.maxBytes, 'maxBytes');
  const maxLines = validLimit(options.maxLines, 'maxLines');
  const final = options.final ?? false;
  let consumedBytes = 0;
  let renderedBytes = 0;
  let text = '';
  let lines = 0;
  let partialLine = false;
  let binary = false;
  let controls = false;
  let needsMoreBytes = false;
  let minimumBytes: number | undefined;

  while (consumedBytes < bytes.length) {
    const token = nextToken(bytes, consumedBytes, final);
    if (token.incomplete) {
      needsMoreBytes = true;
      break;
    }

    const tokenRenderedBytes = encoder.encode(token.rendered).length;
    const nextLines = countLines(lines, partialLine, token.rendered);
    if (nextLines > maxLines) {
      needsMoreBytes = true;
      break;
    }

    const required = Math.max(consumedBytes + token.sourceBytes, renderedBytes + tokenRenderedBytes);
    if (required > maxBytes) {
      needsMoreBytes = true;
      minimumBytes = required;
      break;
    }

    consumedBytes += token.sourceBytes;
    renderedBytes += tokenRenderedBytes;
    text += token.rendered;
    lines = nextLines;
    partialLine = token.rendered === '\n' ? false : true;
    binary ||= token.binary;
    controls ||= token.controls;
  }

  if (consumedBytes < bytes.length) needsMoreBytes = true;
  return {
    text,
    consumedBytes,
    lines,
    binary,
    controls,
    ...(needsMoreBytes ? { needsMoreBytes: true } : {}),
    ...(minimumBytes === undefined ? {} : { minimumBytes }),
  };
}

function validLimit(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${name} must be a non-negative safe integer.`);
  return value;
}

function countLines(lines: number, partialLine: boolean, rendered: string): number {
  if (rendered === '\n') return partialLine ? lines : lines + 1;
  return partialLine ? lines : lines + 1;
}

function nextToken(bytes: Uint8Array, offset: number, final: boolean): Token {
  const first = bytes[offset]!;
  if (first < 0x80) return tokenForCodePoint(first, 1);

  const expectedLength = expectedUtf8Length(first);
  if (expectedLength !== 0 && offset + expectedLength > bytes.length && validUtf8Prefix(bytes, offset)) {
    return final ? invalidByte(first) : { sourceBytes: 0, rendered: '', binary: false, controls: false, incomplete: true };
  }
  const length = utf8Length(bytes, offset);
  if (length === 0) return invalidByte(first);

  let codePoint = first & (length === 2 ? 0x1f : length === 3 ? 0x0f : 0x07);
  for (let index = 1; index < length; index++) codePoint = (codePoint << 6) | (bytes[offset + index]! & 0x3f);
  return tokenForCodePoint(codePoint, length);
}

/** Returns zero for an invalid lead/continuation arrangement. */
function utf8Length(bytes: Uint8Array, offset: number): number {
  const first = bytes[offset]!;
  const second = bytes[offset + 1];
  if (first >= 0xc2 && first <= 0xdf) return continuation(second) ? 2 : 0;
  if (first === 0xe0) return second !== undefined && second >= 0xa0 && second <= 0xbf && continuation(bytes[offset + 2]) ? 3 : 0;
  if ((first >= 0xe1 && first <= 0xec) || (first >= 0xee && first <= 0xef)) return continuation(second) && continuation(bytes[offset + 2]) ? 3 : 0;
  if (first === 0xed) return second !== undefined && second >= 0x80 && second <= 0x9f && continuation(bytes[offset + 2]) ? 3 : 0;
  if (first === 0xf0) return second !== undefined && second >= 0x90 && second <= 0xbf && continuation(bytes[offset + 2]) && continuation(bytes[offset + 3]) ? 4 : 0;
  if (first >= 0xf1 && first <= 0xf3) return continuation(second) && continuation(bytes[offset + 2]) && continuation(bytes[offset + 3]) ? 4 : 0;
  if (first === 0xf4) return second !== undefined && second >= 0x80 && second <= 0x8f && continuation(bytes[offset + 2]) && continuation(bytes[offset + 3]) ? 4 : 0;
  return 0;
}

function expectedUtf8Length(first: number): number {
  if (first >= 0xc2 && first <= 0xdf) return 2;
  if (first >= 0xe0 && first <= 0xef) return 3;
  if (first >= 0xf0 && first <= 0xf4) return 4;
  return 0;
}

/** Whether the available part of a potentially incomplete sequence is valid. */
function validUtf8Prefix(bytes: Uint8Array, offset: number): boolean {
  const first = bytes[offset]!;
  const second = bytes[offset + 1];
  if (second === undefined) return true;
  if (!continuation(second)) return false;
  if ((first === 0xe0 && second < 0xa0) || (first === 0xed && second > 0x9f)
    || (first === 0xf0 && second < 0x90) || (first === 0xf4 && second > 0x8f)) return false;
  for (let index = offset + 2; index < bytes.length; index++) if (!continuation(bytes[index])) return false;
  return true;
}

function continuation(byte: number | undefined): boolean { return byte !== undefined && byte >= 0x80 && byte <= 0xbf; }

function invalidByte(byte: number): Token {
  return { sourceBytes: 1, rendered: `\\x${byte.toString(16).padStart(2, '0').toUpperCase()}`, binary: true, controls: byte <= 0x1f || (byte >= 0x7f && byte <= 0x9f) };
}

function tokenForCodePoint(codePoint: number, sourceBytes: number): Token {
  if (codePoint === 0x0a || codePoint === 0x09) return { sourceBytes, rendered: String.fromCodePoint(codePoint), binary: false, controls: false };
  if (isControl(codePoint)) {
    const rendered = codePoint <= 0xff
      ? `\\x${codePoint.toString(16).padStart(2, '0').toUpperCase()}`
      : `\\u{${codePoint.toString(16).toUpperCase()}}`;
    return { sourceBytes, rendered, binary: codePoint === 0, controls: true };
  }
  return { sourceBytes, rendered: escapeHtml(String.fromCodePoint(codePoint)), binary: false, controls: false };
}

function isControl(codePoint: number): boolean {
  return (codePoint <= 0x1f || (codePoint >= 0x7f && codePoint <= 0x9f)
    || codePoint === 0x061c || codePoint === 0x200e || codePoint === 0x200f
    || (codePoint >= 0x202a && codePoint <= 0x202e)
    || (codePoint >= 0x2066 && codePoint <= 0x2069));
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
}
