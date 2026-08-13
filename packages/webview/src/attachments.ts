// Composer attachments: what the user has hung off the next turn, from the
// moment a file is picked, pasted or captured until the daemon accepts it.
//
// Everything here is plain data. A pending attachment holds the protocol
// payload that will go on the wire plus the display facts the composer needs
// (a preview, real pixel dimensions, decoded size), and no Blob or object URL,
// so an attachment can sit in the message queue across a failed send and still
// render exactly as it did before.
//
// Nothing in here rejects an attachment the protocol has a block for. The
// daemon validates before any runner sees the payload — sniffing magic bytes
// rather than trusting the declared media type — and refuses the turn with a
// per-index reason. A second, more permissive check here would only disagree
// with it. What is refused locally is the file the protocol has no block for
// at all, which the composer cannot turn into an attachment in the first place.

import {
  IMAGE_MEDIA_TYPES,
  estimateImageTokens,
  estimateTextTokens,
  isImageMediaType,
  sumTokenEstimates,
  type Attachment,
  type AttachmentTokenEstimate,
  type TurnTokenEstimate,
} from '@vsagent/protocol';

/** Where an attachment came from, which is what its chip says it is. */
export type AttachmentSource = 'paste' | 'file' | 'selection';

export interface PendingAttachment {
  /** Stable identity for list keys and per-chip removal. */
  id: string;
  source: AttachmentSource;
  /** Exactly what goes on the wire. */
  attachment: Attachment;
  /** Name on the chip. */
  label: string;
  /** Decoded payload size, for base64 attachments. */
  bytes?: number | undefined;
  /**
   * Real pixel dimensions, read from the loaded image rather than guessed.
   * Absent when the browser could not decode it, which makes the turn's token
   * estimate a floor.
   */
  width?: number | undefined;
  height?: number | undefined;
  /** data: URI for the chip's preview, for images carried as base64. */
  previewUrl?: string | undefined;
  /** Selection captures: the selection was empty, so the whole file was taken. */
  wholeFile?: boolean | undefined;
}

/** Media types read as text when they are not an image or a PDF. */
const TEXT_MEDIA_TYPES = [
  'text/plain',
  'text/markdown',
  'text/csv',
  'text/html',
  'text/css',
  'text/javascript',
  'application/json',
  'application/xml',
  'text/xml',
] as const;

/** Media type prefix that marks anything else the browser calls text. */
const TEXT_MEDIA_PREFIX = 'text/';

const PDF_MEDIA_TYPE = 'application/pdf';

/**
 * What the file picker offers. A filter, not a check: the picker's "all files"
 * escape hatch still lets anything through, and classifyMediaType is what
 * actually decides.
 */
export const FILE_INPUT_ACCEPT = [...IMAGE_MEDIA_TYPES, PDF_MEDIA_TYPE, `${TEXT_MEDIA_PREFIX}*`].join(
  ',',
);

/** Refusal for a file the protocol has no content block for. */
export function unsupportedFileMessage(name: string, mediaType: string): string {
  const described = mediaType.length === 0 ? 'an unrecognized type' : mediaType;
  return (
    `${name} cannot be attached: it is ${described}. ` +
    'Attachments can be PNG, JPEG, GIF or WebP images, a PDF, or a text file.'
  );
}

/** Whether a file's media type is one this composer can build a block from. */
export function classifyMediaType(mediaType: string): 'image' | 'pdf' | 'text' | undefined {
  if (isImageMediaType(mediaType)) return 'image';
  if (mediaType === PDF_MEDIA_TYPE) return 'pdf';
  if ((TEXT_MEDIA_TYPES as readonly string[]).includes(mediaType)) return 'text';
  if (mediaType.startsWith(TEXT_MEDIA_PREFIX)) return 'text';
  return undefined;
}

/** Decoded byte length of a base64 payload, without decoding it. */
export function base64ByteLength(data: string): number {
  const clean = data.replace(/=+$/, '');
  return Math.floor((clean.length * 3) / 4);
}

/**
 * Tokens one attachment is expected to add, with what the figure came from.
 *
 * Images are priced on real dimensions when the browser decoded them, and are
 * unknown otherwise. A PDF is unknown rather than extrapolated from its byte
 * count, which tracks embedded fonts far more than it tracks tokens; a URL
 * image is unknown because nothing local ever sees its pixels.
 */
export function estimateAttachment(pending: PendingAttachment): AttachmentTokenEstimate {
  const { attachment } = pending;
  if (attachment.kind === 'text') {
    return { tokens: estimateTextTokens(attachment.text), basis: 'chars' };
  }
  if (attachment.kind === 'image' && pending.width !== undefined && pending.height !== undefined) {
    return { tokens: estimateImageTokens(pending.width, pending.height), basis: 'pixels' };
  }
  return { tokens: 0, basis: 'unknown' };
}

/** The turn-level estimate for everything currently attached. */
export function estimateAttachments(
  pending: readonly PendingAttachment[],
): TurnTokenEstimate {
  return sumTokenEstimates(pending.map(estimateAttachment));
}

/** What the wire carries for a set of pending attachments. */
export function wireAttachments(pending: readonly PendingAttachment[]): Attachment[] {
  return pending.map((p) => p.attachment);
}

/** How the chip names the kind of thing it is. */
export function kindLabel(attachment: Attachment): string {
  switch (attachment.kind) {
    case 'image':
      return 'image';
    case 'imageUrl':
      return 'image URL';
    case 'pdf':
      return 'PDF';
    case 'text':
      return 'text';
  }
}

const BYTES_PER_KILOBYTE = 1024;
const KILOBYTES_PER_MEGABYTE = 1024;

export function formatBytes(bytes: number): string {
  if (bytes < BYTES_PER_KILOBYTE) return `${bytes} B`;
  const kilobytes = bytes / BYTES_PER_KILOBYTE;
  if (kilobytes < KILOBYTES_PER_MEGABYTE) return `${Math.round(kilobytes)} KB`;
  return `${(kilobytes / KILOBYTES_PER_MEGABYTE).toFixed(1)} MB`;
}

/**
 * The second line of a chip: the facts that decide whether this is the right
 * attachment. A selection says whether it is a real selection or the whole
 * file, because the two are very different things to hand a model and the
 * capture makes that choice on the user's behalf.
 */
export function chipDetail(pending: PendingAttachment): string {
  const parts: string[] = [];
  if (pending.attachment.kind === 'text' && pending.source === 'selection') {
    parts.push(pending.wholeFile === true ? 'whole file' : 'selection');
  } else {
    parts.push(kindLabel(pending.attachment));
  }
  if (pending.width !== undefined && pending.height !== undefined) {
    parts.push(`${pending.width}×${pending.height}`);
  }
  if (pending.bytes !== undefined) parts.push(formatBytes(pending.bytes));
  if (pending.attachment.kind === 'text') {
    parts.push(`${pending.attachment.text.length} chars`);
  }
  return parts.join(' · ');
}

/**
 * Characters a mention has to be quoted for. A bare @path ends at the first
 * space, so a path containing one would read as a mention of its first word
 * followed by loose prose.
 */
const MENTION_QUOTE_PATTERN = /\s/;

/**
 * What an accepted mention contributes to the message text.
 *
 * The daemon expands nothing: whatever this returns is literally what the
 * model reads. So a mention is the workspace-relative path, marked with the
 * '@' the user typed — the form Claude Code's own prompts use for "this file",
 * and one the model can hand straight to a read tool. A path containing
 * whitespace is quoted so it still reads as a single path.
 */
export function mentionToken(relative: string): string {
  return MENTION_QUOTE_PATTERN.test(relative) ? `@"${relative}"` : `@${relative}`;
}

/** Reads a file as a base64 payload with no data: URI prefix, plus that URI. */
export function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file.'));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}

export function readAsText(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file.'));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(file);
  });
}

/** The base64 payload of a data: URI, or the whole string when it is not one. */
export function base64FromDataUrl(dataUrl: string): string {
  const comma = dataUrl.indexOf(',');
  return comma < 0 ? dataUrl : dataUrl.slice(comma + 1);
}

/**
 * How long the decoder is given before the image is treated as unmeasurable.
 * A host that fires neither load nor error — jsdom does exactly that — would
 * otherwise leave the estimate waiting forever on a promise that never settles.
 */
const IMAGE_PROBE_TIMEOUT_MS = 5000;

/**
 * Real pixel dimensions of an image the browser can decode, which is where the
 * token estimate's only non-guessed input comes from. Undefined when it cannot
 * be decoded; the estimate then says so rather than inventing a number.
 *
 * Never blocks the chip: the attachment exists first and is measured after, so
 * a failed decode costs the estimate its precision and nothing else.
 */
export function probeImageDimensions(dataUrl: string): Promise<ImageDimensions | undefined> {
  return new Promise((resolve) => {
    if (typeof Image !== 'function') {
      resolve(undefined);
      return;
    }
    const timer = setTimeout(() => resolve(undefined), IMAGE_PROBE_TIMEOUT_MS);
    const settle = (size: ImageDimensions | undefined): void => {
      clearTimeout(timer);
      resolve(size);
    };
    const image = new Image();
    image.onload = () => {
      settle(
        image.naturalWidth > 0 && image.naturalHeight > 0
          ? { width: image.naturalWidth, height: image.naturalHeight }
          : undefined,
      );
    };
    image.onerror = () => settle(undefined);
    image.src = dataUrl;
  });
}

export interface ImageDimensions {
  width: number;
  height: number;
}

/** A file that could not become an attachment, with what to tell the user. */
export interface AttachmentRejection {
  ok: false;
  message: string;
}

export interface AttachmentAccepted {
  ok: true;
  pending: PendingAttachment;
}

export type AttachmentResult = AttachmentAccepted | AttachmentRejection;

/**
 * Turn one picked or pasted file into a pending attachment.
 *
 * An image arrives unmeasured. Its dimensions are read separately, because a
 * decoder that never answers must not be able to keep the chip from appearing
 * at all; until they arrive the estimate calls the image unpriced.
 */
export async function attachmentFromFile(
  file: File,
  id: string,
  source: AttachmentSource,
): Promise<AttachmentResult> {
  const kind = classifyMediaType(file.type);
  if (kind === undefined) {
    return { ok: false, message: unsupportedFileMessage(file.name, file.type) };
  }
  const label = file.name.length > 0 ? file.name : `pasted ${kind}`;
  try {
    if (kind === 'text') {
      const text = await readAsText(file);
      return {
        ok: true,
        pending: {
          id,
          source,
          label,
          attachment: { kind: 'text', text, name: label },
          bytes: file.size,
        },
      };
    }
    const dataUrl = await readAsDataUrl(file);
    const data = base64FromDataUrl(dataUrl);
    if (kind === 'pdf') {
      return {
        ok: true,
        pending: {
          id,
          source,
          label,
          attachment: { kind: 'pdf', data, name: label },
          bytes: base64ByteLength(data),
        },
      };
    }
    // The media type is checked, not sniffed: the daemon sniffs the bytes and
    // refuses a payload that disagrees with its declared type, which is the
    // check that has to be authoritative.
    const mediaType = file.type;
    if (!isImageMediaType(mediaType)) {
      return { ok: false, message: unsupportedFileMessage(label, mediaType) };
    }
    return {
      ok: true,
      pending: {
        id,
        source,
        label,
        attachment: { kind: 'image', mediaType, data, name: label },
        bytes: base64ByteLength(data),
        previewUrl: dataUrl,
      },
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, message: `${label} could not be read: ${detail}` };
  }
}
