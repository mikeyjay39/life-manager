import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

import { deleteCachedFile } from '@/lib/cached-file';

import { takeCameraPhoto, type CameraPhotoResult } from './camera-photo';
import { capturedResult } from './captured-scan';
import { cropPhoto, readUprightSize } from './photo-crop';
import type { CaptureScanOptions, CaptureScanResult, CropRegion, ScanPhoto } from './types';

export { SCAN_JPEG_QUALITY } from './scan-quality';
export type {
  CapturedScan,
  CaptureScanOptions,
  CaptureScanResult,
  CropDecision,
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

async function measurePhoto(uri: string): Promise<ScanPhoto> {
  return { uri, ...(await readUprightSize(uri)) };
}

// A crop failure must never give back the full photo: the user removed parts of
// it for privacy.
async function keepRegion(uri: string, region: CropRegion | null): Promise<CaptureScanResult> {
  if (!region) return capturedResult(uri);
  const croppedUri = await cropPhoto(uri, region);
  await deleteCachedFile(uri);
  return capturedResult(croppedUri);
}

// Deletes each photo that it does not return.
async function cropTakenPhoto(
  takenUri: string,
  cropPage: CaptureScanOptions['cropPage']
): Promise<CaptureScanResult> {
  let uri = takenUri;
  try {
    let photo = await measurePhoto(uri);
    for (;;) {
      const decision = await cropPage(photo);
      if (decision.action === 'use') return await keepRegion(uri, decision.region);
      if (decision.action === 'cancel') {
        await deleteCachedFile(uri);
        return { status: 'canceled' };
      }
      const retaken = await takeCameraPhoto();
      // A canceled or failed retake shows the same photo again.
      if (retaken.status !== 'taken') continue;
      await deleteCachedFile(uri);
      uri = retaken.uri;
      photo = await measurePhoto(uri);
    }
  } catch (err: unknown) {
    console.warn('Could not prepare the scan.', err);
    await deleteCachedFile(uri);
    return { status: 'failed' };
  }
}

/**
 * Takes one photo and lets the caller crop it. The caller owns only the returned
 * file. This function deletes all other photos.
 *
 * ```
 * request permission -- denied -> permission_denied | throws -> unsupported
 * take photo -- canceled -> canceled | throws -> unsupported
 * measure photo -- throws -> delete photo -> failed
 * cropPage(photo)
 *   | cancel -> delete photo -> canceled
 *   | retake -> take photo
 *   |             taken -> delete the old photo -> measure -> cropPage(new)
 *   |             canceled or failed -> cropPage(same photo)
 *   | use, region null -> captured (original file)
 *   | use, region -> cropPhoto -> delete original -> captured (cropped file)
 *                    throws -> delete original -> failed
 * (cropPage rejects -> delete photo -> failed)
 * ```
 */
export async function captureScan({ cropPage }: CaptureScanOptions): Promise<CaptureScanResult> {
  const first = await takeFirstPhoto();
  if (first.status !== 'taken') return first;
  return cropTakenPhoto(first.uri, cropPage);
}
