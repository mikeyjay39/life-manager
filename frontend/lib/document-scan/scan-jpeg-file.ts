import { NORMAL_COMPRESSION, STRONG_COMPRESSION } from './compression-levels';
import { compressPage } from './page-compressor';
import { writeScanCacheFile } from './scan-cache-file';

/**
 * Writes a smaller copy of one page into the app cache. The caller deletes it.
 * The copy can still be over `maxFileBytes`. The caller checks the size.
 */
export async function createSmallerScanJpeg(pageUri: string, maxFileBytes: number): Promise<string> {
  let jpeg = await compressPage(pageUri, NORMAL_COMPRESSION);
  if (jpeg.length > maxFileBytes) {
    jpeg = await compressPage(pageUri, STRONG_COMPRESSION);
  }
  return writeScanCacheFile(jpeg, 'jpg');
}
