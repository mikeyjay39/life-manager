import * as ImagePicker from 'expo-image-picker';

import { capturedResult } from './captured-scan';
import { SCAN_JPEG_QUALITY } from './scan-quality';
import type { CaptureScanResult } from './types';

// The plain camera photo, with no page detection. The caller gets the permission first.
export async function takeCameraPhoto(): Promise<CaptureScanResult> {
  let result: ImagePicker.ImagePickerResult;
  try {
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
  return capturedResult(asset.uri, { knownSize: asset.fileSize });
}
