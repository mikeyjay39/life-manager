import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

import { takeCameraPhoto } from './camera-photo';
import { capturedResult } from './captured-scan';
import { scanPages } from './page-scanner';
import { deleteScannerFile, moveToCache } from './scanner-files';
import type { CaptureScanResult } from './types';

export { SCAN_JPEG_QUALITY } from './scan-quality';
export type { CapturedScan, CaptureScanResult } from './types';

export function isScanAvailable(): boolean {
  return Platform.OS !== 'web';
}

/**
 * Takes one page: the document scanner, or the plain camera when the scanner fails.
 * A captured scan is always in the app cache. The caller deletes it.
 *
 * ```
 * request camera permission -- denied --> permission_denied
 *    | throws --> unsupported
 * scanPages(1)
 *    | canceled ----> canceled (no camera opens)
 *    | unavailable -> plain camera photo (canceled | captured | unsupported)
 *    | scanned -----> delete pages 2..n -> moveToCache(page 1) -> captured
 *                                              | throws -> delete page 1 -> unsupported
 * ```
 */
export async function captureScan(): Promise<CaptureScanResult> {
  try {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return { status: 'permission_denied' };
  } catch (err: unknown) {
    console.warn('Camera capture is not available.', err);
    return { status: 'unsupported' };
  }

  const pages = await scanPages(1);
  switch (pages.status) {
    case 'canceled':
      return { status: 'canceled' };
    case 'unavailable':
      return takeCameraPhoto();
    case 'scanned':
      return keepFirstPage(pages.uris);
  }
}

// iOS ignores the page limit, so the scanner can return more pages than asked.
async function keepFirstPage([firstUri, ...extraUris]: string[]): Promise<CaptureScanResult> {
  await Promise.all(extraUris.map(deleteScannerFile));
  let cachedUri: string;
  try {
    cachedUri = moveToCache(firstUri);
  } catch (err: unknown) {
    console.warn('Could not move the scan into the cache.', err);
    await deleteScannerFile(firstUri);
    return { status: 'unsupported' };
  }
  return capturedResult(cachedUri);
}
