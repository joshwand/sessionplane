// Attachments a client may hang off a user turn: images and documents that
// travel alongside the typed prose in sessions.send.
//
// The shapes here are the subset of the Anthropic Messages content-block
// vocabulary that the Agent SDK's query() was measured to carry end to end on
// 0.3.226 (see packages/daemon/test/attachments.test.ts for the rules these
// constants feed). They are deliberately narrower than the SDK's own
// MessageParam: an unrecognized block type does not throw anywhere in the
// stack, it comes back as an assistant message whose text begins "API Error:
// 400" while the result message still reports subtype "success" with zero
// usage. Nothing downstream can tell that apart from a real answer, so the
// daemon whitelists rather than forwards.

/** Image formats the Messages API accepts as a base64 source. */
export const IMAGE_MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;

export type ImageMediaType = (typeof IMAGE_MEDIA_TYPES)[number];

/** Document formats the Messages API accepts, each with its own source shape. */
export const DOCUMENT_MEDIA_TYPES = ['application/pdf', 'text/plain'] as const;

export type DocumentMediaType = (typeof DOCUMENT_MEDIA_TYPES)[number];

/**
 * An image carried as base64. `data` is unpadded-or-padded standard base64 of
 * the raw file bytes, with no data: URI prefix.
 */
export interface ImageAttachment {
  kind: 'image';
  mediaType: ImageMediaType;
  data: string;
  /** Name to show on the chip. Never sent to the model. */
  name?: string;
}

/**
 * An image the API fetches itself. The URL is resolved by Anthropic's servers,
 * not by the daemon or the extension, so it must be publicly reachable.
 */
export interface ImageUrlAttachment {
  kind: 'imageUrl';
  url: string;
  name?: string;
}

/** A PDF carried as base64. */
export interface PdfAttachment {
  kind: 'pdf';
  data: string;
  /** Passed through as the document block's title, so the model can cite it. */
  name?: string;
}

/**
 * A run of plain text handed over as a document rather than inlined into the
 * prose: a pasted blob, an editor selection, the contents of a dropped text
 * file. `name` becomes the document title the model sees.
 */
export interface TextAttachment {
  kind: 'text';
  text: string;
  name?: string;
}

export type Attachment = ImageAttachment | ImageUrlAttachment | PdfAttachment | TextAttachment;

export const ATTACHMENT_KINDS = ['image', 'imageUrl', 'pdf', 'text'] as const;

export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];

/**
 * Per-attachment ceiling on decoded bytes. The Messages API documents 5MB for
 * a single image or file; a payload over it is rejected upstream, and the
 * rejection arrives as model prose rather than as an error, so the daemon
 * enforces the number itself.
 */
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

/**
 * Ceiling on decoded bytes across one turn's attachments, under the API's
 * 32MB total request size with room left for the system prompt and history.
 */
export const MAX_TURN_ATTACHMENT_BYTES = 24 * 1024 * 1024;

/** Ceiling on attachment count per turn. */
export const MAX_ATTACHMENTS_PER_TURN = 20;

/**
 * Ceiling on either pixel dimension of an image. The Messages API documents
 * 8000x8000 as the largest image it accepts (1000x1000 when a request carries
 * more than 20 images, which this build's attachment ceiling already forbids).
 * An image over it is rejected upstream, and that rejection arrives as
 * "API Error: 400" prose under a success result, so the daemon enforces it.
 *
 * The bound is also what keeps a header-declared size from being believed: a
 * 24-byte PNG that declares 0xFFFFFFFF square is a well-formed header, and
 * estimating it produces a number in the quadrillions that a UI would post as
 * a definitive token count.
 */
export const MAX_IMAGE_DIMENSION = 8000;

/**
 * Pixels per token for image input, from the Messages API's documented
 * width * height / 750 formula. Confirmed against a live turn: an 840x216 PNG
 * moved cache_creation_input_tokens by 253 over the same turn without it,
 * against 242 predicted, the remainder being the differing prompt text.
 */
export const IMAGE_PIXELS_PER_TOKEN = 750;

/**
 * Characters per token used when estimating text. A coarse English-prose
 * average; code and non-Latin scripts run denser, so this can be low by a
 * factor of two or more on the wrong input.
 */
export const TEXT_CHARS_PER_TOKEN = 4;

/**
 * Tokens an image of these pixel dimensions is expected to cost.
 *
 * An estimate, always. No API response and no transcript record on disk
 * attributes tokens to a single content block: usage reports only aggregate
 * input_tokens and the cache_creation / cache_read pair for the whole turn.
 * Anything a UI shows from this must be labelled as an estimate.
 */
export function estimateImageTokens(width: number, height: number): number {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return 0;
  return Math.ceil((width * height) / IMAGE_PIXELS_PER_TOKEN);
}

/** Tokens a run of text is expected to cost. Estimate, on the same footing. */
export function estimateTextTokens(text: string): number {
  if (text.length === 0) return 0;
  return Math.ceil(text.length / TEXT_CHARS_PER_TOKEN);
}

/** Whether a wire value names an image media type this build accepts. */
export function isImageMediaType(value: string): value is ImageMediaType {
  return (IMAGE_MEDIA_TYPES as readonly string[]).includes(value);
}

/** Whether a wire value names a document media type this build accepts. */
export function isDocumentMediaType(value: string): value is DocumentMediaType {
  return (DOCUMENT_MEDIA_TYPES as readonly string[]).includes(value);
}

/** Whether a wire value names an attachment kind this build accepts. */
export function isAttachmentKind(value: string): value is AttachmentKind {
  return (ATTACHMENT_KINDS as readonly string[]).includes(value);
}

/**
 * An attachment's estimated token cost, with the inputs that produced it.
 *
 * `tokens` is never exact. `basis` says what it was derived from so a UI can
 * say so too: 'pixels' when real image dimensions were read out of the file
 * header, 'chars' for text, 'unknown' when neither was available (a URL image
 * the daemon never sees the bytes of, or an image whose header did not parse).
 */
export interface AttachmentTokenEstimate {
  tokens: number;
  basis: 'pixels' | 'chars' | 'unknown';
}

/**
 * Turn-level estimate for a set of attachments.
 *
 * `partial` is true when at least one attachment could not be estimated, which
 * makes `tokens` a floor rather than a best guess.
 */
export interface TurnTokenEstimate {
  tokens: number;
  partial: boolean;
}

/** Sum per-attachment estimates into one turn-level figure. */
export function sumTokenEstimates(estimates: readonly AttachmentTokenEstimate[]): TurnTokenEstimate {
  let tokens = 0;
  let partial = false;
  for (const estimate of estimates) {
    tokens += estimate.tokens;
    if (estimate.basis === 'unknown') partial = true;
  }
  return { tokens, partial };
}

/** Codex-native references resolved on the daemon host. */
export type CodexNativeInput =
  | { type: 'localImage'; path: string }
  | { type: 'mention' | 'skill'; name: string; path: string };
