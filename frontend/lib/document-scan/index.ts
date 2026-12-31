import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

import { takeCameraPhoto } from './camera-photo';
import { capturedResult } from './captured-scan';
import { scanPages } from './page-scanner';
import { createScanPdfFile } from './scan-pdf-file';
import { deleteScannerFile, moveToCache } from './scanner-files';
import type { CaptureScanOptions, CaptureScanResult } from './types';

export { SCAN_JPEG_QUALITY } from './scan-quality';
export type { CapturedScan, CaptureScanOptions, CaptureScanResult } from './types';

export function isScanAvailable(): boolean {
  return Platform.OS !== 'web';
}

/**
 * Takes the pages with the document scanner, or one photo with the plain camera when
 * the scanner fails. One page gives a JPEG. More pages give one PDF.
 * A captured scan is always in the app cache. The caller deletes it.
 *
 * ```
 * request camera permission -- denied --> permission_denied
 *    | throws --> unsupported
 * scanPages(maxPages)
 *    | canceled ----> canceled (no camera opens)
 *    | unavailable -> plain camera photo (canceled | captured | unsupported)
 *    | scanned -----> delete the pages after maxPages
 *                        | 1 page --> moveToCache -> captured (JPEG)
 *                        |               | throws -> delete the page -> unsupported
 *                        | n pages -> createScanPdfFile -> captured (PDF)
 *                                        | throws -> failed
 *                                     (always delete the n page files)
 * ```
 */
export async function captureScan(options: CaptureScanOptions): Promise<CaptureScanResult> {
  try {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return { status: 'permission_denied' };
  } catch (err: unknown) {
    console.warn('Camera capture is not available.', err);
    return { status: 'unsupported' };
  }

  const pages = await scanPages(options.maxPages);
  switch (pages.status) {
    case 'canceled':
      return { status: 'canceled' };
    case 'unavailable':
      return takeCameraPhoto();
    case 'scanned':
      return keepPagesWithinLimit(pages.uris, options);
  }
}

// iOS ignores the page limit, so the scanner can return more pages than asked.
async function keepPagesWithinLimit(
  pageUris: string[],
  { maxPages, maxFileBytes }: CaptureScanOptions
): Promise<CaptureScanResult> {
  const keptUris = pageUris.slice(0, maxPages ?? pageUris.length);
  const skippedUris = pageUris.slice(keptUris.length);
  await Promise.all(skippedUris.map(deleteScannerFile));
  return keptUris.length === 1
    ? keepSinglePage(keptUris[0], skippedUris.length)
    : joinPages(keptUris, maxFileBytes, skippedUris.length);
}

async function keepSinglePage(uri: string, skippedPageCount: number): Promise<CaptureScanResult> {
  let cachedUri: string;
  try {
    cachedUri = moveToCache(uri);
  } catch (err: unknown) {
    console.warn('Could not move the scan into the cache.', err);
    await deleteScannerFile(uri);
    return { status: 'unsupported' };
  }
  return capturedResult(cachedUri, { skippedPageCount });
}

async function joinPages(
  pageUris: string[],
  maxFileBytes: number | null,
  skippedPageCount: number
): Promise<CaptureScanResult> {
  try {
    const { uri, size } = await createScanPdfFile(pageUris, maxFileBytes);
    const name = `scan-${Date.now()}.pdf`;
    return {
      status: 'captured',
      scan: { uri, name, mimeType: 'application/pdf', size, skippedPageCount },
    };
  } catch (err: unknown) {
    console.warn('Could not make the PDF of the scan.', err);
    return { status: 'failed' };
  } finally {
    await Promise.all(pageUris.map(deleteScannerFile));
  }
}
