import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

import type { CaptureScanResult } from './types';

export type { CapturedScan, CaptureScanResult } from './types';

// A 12 MP camera JPEG at 0.7 is about 2-4 MB. That is well under the default
// max_file_bytes (10 MB). The form still checks the size.
export const SCAN_JPEG_QUALITY = 0.7;

export function isScanAvailable(): boolean {
  return Platform.OS !== 'web';
}

export async function captureScan(): Promise<CaptureScanResult> {
  let result: ImagePicker.ImagePickerResult;
  try {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return { status: 'permission_denied' };
    result = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      quality: SCAN_JPEG_QUALITY,
      allowsEditing: false,
      exif: false,
    });
  } catch (err: unknown) {
    // A device with no camera, or a simulator, throws here.
    console.warn('Camera capture is not available.', err);
    return { status: 'unsupported' };
  }

  if (result.canceled || !result.assets?.length) return { status: 'canceled' };

  const asset = result.assets[0];
  const size = asset.fileSize ?? readFileSize(asset.uri);
  // The expo-image-picker camera writes JPEG on iOS and Android (quality is JPEG
  // compression). So this module adds no image converter. The backend rejects HEIC with 400.
  return {
    status: 'captured',
    scan: { uri: asset.uri, name: `scan-${Date.now()}.jpg`, mimeType: 'image/jpeg', size },
  };
}

// An unknown size must not lose the photo: the server also checks the size.
function readFileSize(uri: string): number | undefined {
  try {
    return new File(uri).size;
  } catch (err: unknown) {
    console.warn('Could not read the scan file size.', err);
    return undefined;
  }
}

export async function deleteScan(uri: string): Promise<void> {
  try {
    const file = new File(uri);
    if (!file.exists) return; // Already gone is not an error.
    file.delete();
  } catch (err: unknown) {
    console.warn('Could not delete the scan file.', err);
  }
}
