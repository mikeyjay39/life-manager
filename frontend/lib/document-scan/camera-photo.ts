import * as ImagePicker from 'expo-image-picker';

import { waitForCameraToClose } from './camera-dismissal';
import { SCAN_JPEG_QUALITY } from './scan-quality';

export type CameraPhotoResult =
  | { status: 'taken'; uri: string }
  | { status: 'canceled' }
  | { status: 'unsupported' };

/** Opens the camera. The caller must have the camera permission. */
export async function takeCameraPhoto(): Promise<CameraPhotoResult> {
  let result: ImagePicker.ImagePickerResult;
  try {
    // The expo-image-picker camera writes JPEG on iOS and Android (quality is JPEG
    // compression). The backend rejects HEIC with 400.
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
  await waitForCameraToClose();

  if (result.canceled || !result.assets?.length) return { status: 'canceled' };
  return { status: 'taken', uri: result.assets[0].uri };
}
