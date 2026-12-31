import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

import { takeCameraPhoto, type CameraPhotoResult } from './camera-photo';
import { runScanSession } from './scan-session';
import type { CaptureScanOptions, CaptureScanResult } from './types';

export { SCAN_JPEG_QUALITY } from './scan-quality';
export type {
  CapturedScan,
  CaptureScanOptions,
  CaptureScanResult,
  CropDecision,
  CropPageRequest,
  CropRegion,
  ScanPhoto,
} from './types';

export function isScanAvailable(): boolean {
  return Platform.OS !== 'web';
}

async function takeFirstPhoto(): Promise<CameraPhotoResult | { status: 'permission_denied' }> {
  try {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return { status: 'permission_denied' };
  } catch (err: unknown) {
    console.warn('Camera capture is not available.', err);
    return { status: 'unsupported' };
  }
  return takeCameraPhoto();
}

/**
 * Takes one or more photos and lets the caller crop each one. One page gives a
 * JPEG. More pages give one PDF. The caller owns only the returned file. This
 * function deletes all other files.
 *
 * ```
 * request permission -- denied -> permission_denied | throws -> unsupported
 * take photo -- canceled -> canceled | throws -> unsupported
 * measure photo, then for each page:
 * cropPage({ photo, pageNumber, canAddPage })
 *   | cancel -> canceled
 *   | retake -> take photo
 *   |             taken -> delete the old photo -> measure -> cropPage(new)
 *   |             canceled -> cropPage(same photo) | failed -> the same, with cameraFailed
 *   | addPage, canAddPage false -> cropPage(same photo)
 *   | addPage -> take the next photo first
 *   |             canceled -> cropPage(same photo) | failed -> the same, with cameraFailed
 *   |             taken -> crop and keep the current page -> measure -> cropPage(next)
 *   | use -> crop and keep the current page
 *              1 page  -> over maxFileBytes? createSmallerScanJpeg -> captured (JPEG)
 *              n pages -> createScanPdfFile(pages, maxFileBytes) -> captured (PDF)
 * crop: region null -> keep the original file | else cropPhoto -> delete original
 * (a measure, crop, PDF, or cropPage error -> failed)
 * each result: delete all files that it does not return
 * ```
 */
export async function captureScan(options: CaptureScanOptions): Promise<CaptureScanResult> {
  const first = await takeFirstPhoto();
  if (first.status !== 'taken') return first;
  return runScanSession(first.uri, options);
}
