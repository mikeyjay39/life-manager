import { NORMAL_COMPRESSION, STRONG_COMPRESSION } from './compression-levels';
import { compressPage, type CompressionLevel } from './page-compressor';
import { writeScanCacheFile } from './scan-cache-file';
import { buildScanPdf } from './scan-pdf';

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
  return { uri: await writeScanCacheFile(pdf, 'pdf'), size: pdf.length };
}

async function buildCompressedPdf(pageUris: string[], level: CompressionLevel) {
  const pages: Uint8Array[] = [];
  // One page at a time: a decoded page uses much memory.
  for (const uri of pageUris) {
    pages.push(await compressPage(uri, level));
  }
  return buildScanPdf(pages);
}
