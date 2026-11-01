import { readFile, stat } from 'node:fs/promises';
import { extname } from 'node:path';

/** Largest image file the host will inline into the webview as a data: URI. */
export const MAX_INLINE_IMAGE_BYTES = 10 * 1024 * 1024;

/** SVG is served through <img>, which does not execute scripts. */
const IMAGE_MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

export type ImageReadResult =
  | { ok: true; dataUri: string }
  | { ok: false; reason: string };

export async function readImageAsDataUri(absolutePath: string, maxBytes = MAX_INLINE_IMAGE_BYTES): Promise<ImageReadResult> {
  const mime = IMAGE_MIME_BY_EXTENSION[extname(absolutePath).toLowerCase()];
  if (mime === undefined) return { ok: false, reason: 'not an image file' };
  try {
    const info = await stat(absolutePath);
    if (!info.isFile()) return { ok: false, reason: 'not a file' };
    if (info.size > maxBytes) return { ok: false, reason: `larger than the ${Math.round(maxBytes / (1024 * 1024))} MB limit` };
    const bytes = await readFile(absolutePath);
    return { ok: true, dataUri: `data:${mime};base64,${bytes.toString('base64')}` };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return { ok: false, reason: code === 'ENOENT' ? 'file not found' : `could not be read (${code ?? 'error'})` };
  }
}
