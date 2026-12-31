import { File, Paths } from 'expo-file-system';

import { deleteCachedFile } from '@/lib/cached-file';

import { compressPage, type CompressionLevel } from './page-compressor';
import { buildScanPdf } from './scan-pdf';

// Two fixed levels. The normal level keeps small text readable on a full page (about
// 170 dpi on A4). The strong level is only for a PDF that is over the file size limit.
export const NORMAL_COMPRESSION: CompressionLevel = { maxEdge: 2000, quality: 0.7 };
export const STRONG_COMPRESSION: CompressionLevel = { maxEdge: 1400, quality: 0.5 };

/**
 * Writes one PDF of the pages into the app cache. The caller deletes it.
 * The PDF can still be over `maxFileBytes`. The caller checks the size.
 *
 * ```
 * compress each page (normal) -> buildScanPdf
 *    | over maxFileBytes? -> compress the original pages (strong) -> buildScanPdf
 * write to the cache
 *    | throws -> delete the partial file -> throw
 * ```
 */
export async function createScanPdfFile(
  pageUris: string[],
  maxFileBytes: number | null
): Promise<{ uri: string; size: number }> {
  let pdf = await buildCompressedPdf(pageUris, NORMAL_COMPRESSION);
  if (maxFileBytes !== null && pdf.length > maxFileBytes) {
    pdf = await buildCompressedPdf(pageUris, STRONG_COMPRESSION);
  }
  return { uri: await writeToCache(pdf), size: pdf.length };
}

async function buildCompressedPdf(pageUris: string[], level: CompressionLevel) {
  const pages: Uint8Array[] = [];
  // One page at a time: a decoded page uses much memory.
  for (const uri of pageUris) {
    pages.push(await compressPage(uri, level));
  }
  return buildScanPdf(pages);
}

async function writeToCache(pdf: Uint8Array): Promise<string> {
  const file = new File(Paths.cache, `scan-${Date.now()}.pdf`);
  try {
    file.write(pdf);
  } catch (err: unknown) {
    await deleteCachedFile(file.uri);
    throw err;
  }
  return file.uri;
}
