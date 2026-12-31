import { Platform } from 'react-native';

const IOS_CAMERA_DISMISSAL_MS = 700;

// expo-image-picker resolves before its dismiss(animated: true) ends
// (ios/ImagePickerHandler.swift). iOS silently refuses a Modal that opens during
// that time.
export async function waitForCameraToClose(): Promise<void> {
  if (Platform.OS !== 'ios') return;
  await new Promise<void>((resolve) => setTimeout(resolve, IOS_CAMERA_DISMISSAL_MS));
}
