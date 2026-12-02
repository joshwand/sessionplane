// Publishes captured shots to docs/images as losslessly recompressed PNGs.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

export const COMPRESSION_LEVEL = 9;
export const OPTIMIZE_EFFORT = 10;
const BYTES_PER_KB = 1024;

export function formatSize(bytes) {
  return `${(bytes / BYTES_PER_KB).toFixed(1)} KB`;
}

export function describeSizes(name, before, after) {
  const pct = before ? Math.round((1 - after / before) * 100) : 0;
  return `${name}.png: ${formatSize(before)} -> ${formatSize(after)} (-${pct}%)`;
}

/** Writes an optimized copy of src to dest and returns {before, after} byte sizes. */
export async function optimizePng(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  await sharp(src)
    .png({ palette: false, compressionLevel: COMPRESSION_LEVEL, effort: OPTIMIZE_EFFORT })
    .toFile(dest);
  return { before: fs.statSync(src).size, after: fs.statSync(dest).size };
}
